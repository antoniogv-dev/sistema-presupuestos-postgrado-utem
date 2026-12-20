import { parseMemoSnapshot, type MemoSnapshot } from "./approved-memo-ledger";
import type { CohortBudget } from "../calculations/types";

export const VRAF_REVISION_KIND = "OFFICIAL_VRAF_MEMO_V1";
type CohortIdentity = {
  programCode: string;
  startYear: number;
  startSemester: number;
  academicVersion: string;
};

export function memoMatchesCohort(memo: MemoSnapshot, cohort: CohortIdentity) {
  return memo.programCode === cohort.programCode &&
    memo.startYear === cohort.startYear && memo.startSemester === cohort.startSemester &&
    memo.academicVersion === cohort.academicVersion.trim().toUpperCase().replace(/^0+(?=\d)/, "");
}

export function readAppliedMemo(snapshot: unknown, cohort: CohortIdentity): MemoSnapshot | undefined {
  let data = snapshot;
  if (typeof snapshot === "string") {
    try { data = JSON.parse(snapshot) as unknown; } catch { return; }
  }
  if (!data || typeof data !== "object" || !("kind" in data) || data.kind !== VRAF_REVISION_KIND) return;
  const memo = parseMemoSnapshot("memo" in data ? data.memo : undefined);
  if (!memoMatchesCohort(memo, cohort)) throw new Error("El memorándum oficial no corresponde a la identidad de esta cohorte.");
  return memo;
}

export function documentedAnnualFlows(budget: CohortBudget) {
  return budget.officialMemo?.flows.map(f => ({
    year: Number(f.period.slice(0, 4)),
    totalIncome: f.incomeAsPrinted,
    totalExpenses: f.expensesAsPrinted + f.centralOverheadOutsideExpenses + f.facultyOverheadOutsideExpenses,
    netFlow: f.netAsPrinted,
    nonAcademicHonoraria: 0,
    operational: 0,
    software: 0,
  }));
}
