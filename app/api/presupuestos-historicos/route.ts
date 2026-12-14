import { apiError, hasAnyAccess, requireApiIdentity } from "@/lib/auth/api-access";
import { canAddMemoDetail, MAX_MEMO_JSON_BYTES, normalizeProgramName, parseMemoSnapshot } from "@/lib/finance/approved-memo-ledger";
import { d1Database } from "@/lib/runtime-env";

const headers = { "Cache-Control": "private, no-store" };
const unavailable = () => Response.json({ error: "El registro histórico no está disponible. Las proyecciones existentes no fueron modificadas." }, { status: 503, headers });

export async function GET(request: Request) {
  try {
    const identity = await requireApiIdentity(request);
    if (identity.source === "INTERNAL_SERVICE" || !hasAnyAccess(identity, ["APROBADOR", "GESTOR", "LECTOR", "CREADOR", "VISTO_BUENO"]))
      return Response.json({ error: "Sin acceso al registro histórico." }, { status: 403, headers });
    try {
      const rawCode = new URL(request.url).searchParams.get("program");
      const programCode = rawCode?.trim().toUpperCase() ?? null;
      if (programCode !== null && !/^[A-Z0-9-]{1,30}$/.test(programCode)) {
        return Response.json({ error: "Código de programa inválido." }, { status: 400, headers });
      }
      const rows = await d1Database().prepare(`
        SELECT m."payload", p."name" AS "programName", p."costCenter" AS "costCenter"
        FROM "ApprovedMemoSnapshot" m JOIN "Program" p ON p."id" = m."programId"
        WHERE (?1 IS NULL OR p."code" = ?1)
        ORDER BY m."startYear" DESC, m."startSemester" DESC, p."code", m."academicVersion"
        LIMIT 501
      `).bind(programCode).all<{ payload: string; programName: string; costCenter: string | null }>();
      const result = rows.results ?? [];
      if (result.length > 500) return Response.json({ error: "Se superó el límite de consulta; el historial no se mostrará incompleto." }, { status: 409, headers });
      return Response.json({ canRegister: hasAnyAccess(identity, ["APROBADOR"]), entries: result.map(row => ({
        snapshot: parseMemoSnapshot(JSON.parse(row.payload)), programName: row.programName, costCenter: row.costCenter,
      })) }, { headers });
    } catch { return unavailable(); }
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    const identity = await requireApiIdentity(request);
    if (identity.source === "INTERNAL_SERVICE" || !hasAnyAccess(identity, ["APROBADOR"]))
      return Response.json({ error: "Sólo una cuenta con aprobación puede registrar un memorándum cotejado." }, { status: 403, headers });
    const origin = request.headers.get("origin");
    const requestUrl = new URL(request.url);
    // Next may normalize a host such as 127.0.0.1 to localhost in Request.url.
    // Use the request's Host as the comparison target, never a forwarded Origin.
    const host = request.headers.get("host") ?? requestUrl.host;
    const sameOrigin = origin === `${requestUrl.protocol}//${host}`;
    if (!sameOrigin || request.headers.get("sec-fetch-site") === "cross-site") {
      return Response.json({ error: "Abra el registro desde la sesión de la plataforma." }, { status: 403, headers });
    }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? ""))
      return Response.json({ error: "Formato no admitido." }, { status: 415, headers });
    const reader = request.body?.getReader();
    if (!reader) return Response.json({ error: "Archivo vacío." }, { status: 400, headers });
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const result = await reader.read();
        if (result.done) break;
        size += result.value.byteLength;
        if (size > MAX_MEMO_JSON_BYTES) {
          void reader.cancel().catch(() => {});
          return Response.json({ error: "El registro supera el tamaño permitido." }, { status: 413, headers });
        }
        chunks.push(result.value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.byteLength; }
    let snapshot;
    try {
      const raw: unknown = JSON.parse(new TextDecoder().decode(bytes));
      if (typeof raw !== "object" || raw === null || !("documentReviewed" in raw) || raw.documentReviewed !== true || !("snapshot" in raw)) {
        return Response.json({ error: "Confirme que cotejó el memorándum firmado y su vigencia." }, { status: 400, headers });
      }
      snapshot = parseMemoSnapshot(raw.snapshot);
    } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Registro inválido." }, { status: 400, headers }); }
    const payload = JSON.stringify(snapshot);
    try {
      const db = d1Database();
      const program = await db.prepare('SELECT "id", "name" FROM "Program" WHERE "code" = ? LIMIT 1').bind(snapshot.programCode).first<{ id: string; name: string }>();
      if (!program || normalizeProgramName(program.name) !== normalizeProgramName(snapshot.programName)) return Response.json({ error: "El código y nombre del memo no coinciden con un mismo programa existente." }, { status: 400, headers });
      const key = [program.id, snapshot.startYear, snapshot.startSemester, snapshot.academicVersion] as const;
      const result = await db.prepare(`
        INSERT INTO "ApprovedMemoSnapshot" ("programId","startYear","startSemester","academicVersion","memoReference","sourceHash","payload","recordedBy")
        VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT ("programId","startYear","startSemester","academicVersion") DO NOTHING
      `).bind(...key,snapshot.memoReference,snapshot.sourceHash,payload,identity.userId).run();
      if (result.meta.changes === 1) return Response.json({ created: true }, { status: 201, headers });
      const prior = await db.prepare(`
        SELECT "payload" FROM "ApprovedMemoSnapshot" WHERE "programId"=? AND "startYear"=? AND "startSemester"=? AND "academicVersion"=?
      `).bind(...key).first<{ payload: string }>();
      if (prior?.payload === payload) return Response.json({ created: false, duplicate: true }, { headers });
      if (prior && canAddMemoDetail(parseMemoSnapshot(JSON.parse(prior.payload)), snapshot)) {
        const updated = await db.prepare(`
          UPDATE "ApprovedMemoSnapshot" SET "payload"=?
          WHERE "programId"=? AND "startYear"=? AND "startSemester"=? AND "academicVersion"=? AND "payload"=?
        `).bind(payload,...key,prior.payload).run();
        if (updated.meta.changes === 1) return Response.json({ created: false, supplemented: true }, { headers });
      }
      return Response.json({ error: "Ya hay un registro para esta cohorte y versión. No se sobrescribió; coteje el memo que debe regir." }, { status: 409, headers });
    } catch { return unavailable(); }
  } catch (error) { return apiError(error); }
}
