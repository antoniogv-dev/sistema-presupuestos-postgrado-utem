import { z } from "zod";
import { apiError, hasAccess, requireApiIdentity } from "@/lib/auth/api-access";
import { d1Database } from "@/lib/runtime-env";
import { d1Id, d1Json, runD1Batch } from "@/lib/database/d1-atomic";
import { parseMemoSnapshot, normalizeProgramName } from "@/lib/finance/approved-memo-ledger";
import { memoMatchesCohort, readAppliedMemo, VRAF_REVISION_KIND } from "@/lib/finance/official-budget-memo";

type Context = { params: Promise<{ budgetId: string }> };
type Candidate = {
  id: string; programId: string; code: string; name: string; programStatus: string;
  cohortName: string; startYear: number; startSemester: number; programVersionLabel: string;
  status: string; workflowStage: string; version: number | null; snapshot: string | null; payload: string | null;
};
const inputSchema = z.object({
  expectedRevision: z.number().int().positive(),
  reviewed: z.literal(true),
  memoReference: z.string().regex(/^\d{1,8}\/20\d{2}$/),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
});

async function candidate(id: string) {
  return d1Database().prepare(`
    SELECT b."id", b."programId", p."code", p."name", p."status" AS "programStatus",
      b."cohortName", b."startYear", b."startSemester", b."programVersionLabel",
      b."status", b."workflowStage", v."number" AS "version", v."snapshot", m."payload"
    FROM "CohortBudget" b JOIN "Program" p ON p."id"=b."programId"
    LEFT JOIN "BudgetVersion" v ON v."budgetId"=b."id" AND v."number"=(
      SELECT MAX(z."number") FROM "BudgetVersion" z WHERE z."budgetId"=b."id")
    LEFT JOIN "ApprovedMemoSnapshot" m ON m."programId"=b."programId"
      AND m."startYear"=b."startYear" AND m."startSemester"=b."startSemester"
      AND m."academicVersion"=b."programVersionLabel"
    WHERE b."id"=? AND b."deletedAt" IS NULL
  `).bind(id).first<Candidate>();
}
function inspect(b: Candidate | null) {
  if (!b || b.programStatus !== "ACTIVO" || b.status === "REEMPLAZADO" || !b.version || !b.payload ||
      /[·–-]\s*copia\b/i.test(b.cohortName)) return null;
  const memo = parseMemoSnapshot(JSON.parse(b.payload));
  const identity = { programCode: b.code, startYear: b.startYear, startSemester: b.startSemester, academicVersion: b.programVersionLabel };
  if (!memoMatchesCohort(memo, identity) || normalizeProgramName(memo.programName) !== normalizeProgramName(b.name)) return null;
  const displayIdentity = b.cohortName.match(/\b(20\d{2})-([12])S\b/i);
  if (displayIdentity && (+displayIdentity[1] !== b.startYear || +displayIdentity[2] !== b.startSemester)) return null;
  if (readAppliedMemo(b.snapshot, identity)) return null;
  return memo;
}

export async function GET(request: Request, context: Context) {
  try {
    const user = await requireApiIdentity(request);
    if (user.source === "INTERNAL_SERVICE" || !hasAccess(user, "APROBADOR")) throw new Error("FORBIDDEN");
    const b = await candidate((await context.params).budgetId);
    const memo = inspect(b);
    return Response.json(memo ? { memo, expectedRevision: b?.version } : { memo: null }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    const user = await requireApiIdentity(request);
    if (user.source === "INTERNAL_SERVICE" || !hasAccess(user, "APROBADOR")) throw new Error("FORBIDDEN");
    const url = new URL(request.url);
    if (request.headers.get("origin") !== `${url.protocol}//${request.headers.get("host") ?? url.host}` ||
        request.headers.get("sec-fetch-site") === "cross-site") throw new Error("FORBIDDEN");
    const input = inputSchema.parse(await request.json());
    const b = await candidate((await context.params).budgetId);
    const memo = inspect(b);
    if (!b || !memo || b.version !== input.expectedRevision || memo.memoReference !== input.memoReference || memo.sourceHash !== input.sourceHash)
      return Response.json({ error: "Cambió la ficha o el respaldo. Actualice y coteje nuevamente." }, { status: 409 });
    const db = d1Database();
    const version = d1Id("budget-version");
    const note = `Presupuesto oficial documentado por Memo VRAF N.º ${memo.memoReference}. No se recalculó ni se cambió la formulación anterior.`;
    const revision = { kind: VRAF_REVISION_KIND, memo };
    // A concurrent revision or a second approved budget must prevent this whole batch.
    const writes = await runD1Batch([
      db.prepare(`
        INSERT INTO "BudgetVersion" ("id","budgetId","number","status","snapshot","changeNote","createdAt")
        SELECT ?,b."id",?,'APROBADO',?,?,CURRENT_TIMESTAMP
        FROM "CohortBudget" b JOIN "Program" p ON p."id"=b."programId"
        JOIN "ApprovedMemoSnapshot" m ON m."programId"=b."programId" AND m."startYear"=b."startYear" AND m."startSemester"=b."startSemester" AND m."academicVersion"=b."programVersionLabel"
        WHERE b."id"=? AND b."deletedAt" IS NULL AND p."status"='ACTIVO'
          AND b."cohortName"=? AND b."status"=? AND b."workflowStage"=? AND m."payload"=?
          AND (SELECT MAX(v."number") FROM "BudgetVersion" v WHERE v."budgetId"=b."id")=?
          AND NOT EXISTS (SELECT 1 FROM "CohortBudget" x WHERE x."programId"=b."programId" AND x."id"<>b."id"
            AND x."deletedAt" IS NULL AND x."status"='APROBADO' AND x."startYear"=b."startYear"
            AND x."startSemester"=b."startSemester" AND x."programVersionLabel"=b."programVersionLabel")
      `).bind(version, b.version + 1, d1Json(revision), note, b.id, b.cohortName, b.status, b.workflowStage, b.payload, b.version),
      db.prepare(`UPDATE "BudgetVersion" SET "status"='REEMPLAZADO' WHERE "budgetId"=? AND "id"<>? AND "status"='APROBADO' AND EXISTS (SELECT 1 FROM "BudgetVersion" WHERE "id"=? AND "budgetId"=?)`)
        .bind(b.id, version, version, b.id),
      db.prepare(`UPDATE "CohortBudget" SET "status"='APROBADO',"workflowStage"='FINALIZADO',"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=? AND EXISTS (SELECT 1 FROM "BudgetVersion" WHERE "id"=? AND "budgetId"=?)`)
        .bind(b.id, version, b.id),
      db.prepare(`INSERT INTO "BudgetWorkflowEvent" ("id","budgetId","userId","role","action","fromStage","toStage","comment","createdAt")
        SELECT ?,?,?,'APROBADOR','APPLY_VRAF_MEMO',?,'FINALIZADO',?,CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM "BudgetVersion" WHERE "id"=? AND "budgetId"=?)`)
        .bind(d1Id("workflow"), b.id, user.userId, b.workflowStage, note, version, b.id),
      db.prepare(`INSERT INTO "Approval" ("id","budgetId","versionId","userId","decision","level","comment","decidedAt","createdAt")
        SELECT ?,?,?,?,'APROBADO','APROBACION',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM "BudgetVersion" WHERE "id"=? AND "budgetId"=?)`)
        .bind(d1Id("approval"), b.id, version, user.userId, note, version, b.id),
      db.prepare(`INSERT INTO "AuditLog" ("id","userId","budgetId","versionId","entity","entityId","action","previousValue","newValue","createdAt")
        SELECT ?,?,?,?,'CohortBudget',?,'APPLY_VRAF_MEMO',?,?,CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM "BudgetVersion" WHERE "id"=? AND "budgetId"=?)`)
        .bind(d1Id("audit"), user.userId, b.id, version, b.id, d1Json({ status: b.status, version: b.version }), d1Json({ memoReference: memo.memoReference, sourceHash: memo.sourceHash }), version, b.id),
    ]);
    if (writes[0]?.meta.changes !== 1) return Response.json({ error: "La ficha cambió o ya existe otra versión aprobada para la misma cohorte." }, { status: 409 });
    return Response.json({ applied: true, memoReference: memo.memoReference }, { status: 201 });
  } catch (error) { return apiError(error); }
}
