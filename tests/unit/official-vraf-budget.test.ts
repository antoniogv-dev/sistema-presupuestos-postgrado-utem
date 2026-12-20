import { describe, expect, it } from "vitest";
import { memoMatchesCohort, readAppliedMemo, VRAF_REVISION_KIND } from "../../lib/finance/official-budget-memo";
import { consolidateBudgets } from "../../lib/calculations/consolidation";
import { institutionalParameters } from "../../lib/demo-data";
import type { CohortBudget } from "../../lib/calculations/types";
import type { MemoSnapshot } from "../../lib/finance/approved-memo-ledger";

const identity = { programCode: "PILOTO", startYear: 2027, startSemester: 1 as const, academicVersion: "2" };
const memo: MemoSnapshot = {
  ...identity, programName: "Programa piloto ficticio", memoReference: "5/2026", memoDate: "2026-09-07",
  sourceFile: "ejemplo.pdf", sourceHash: "a".repeat(64), initialStudents: null, notes: "",
  flows: [
    { period: "2027", incomeAsPrinted: 1100, expensesAsPrinted: 600, netAsPrinted: 500,
      openingBalance: 0, carryBasis: "INCLUIDO", centralOverheadOutsideExpenses: 0, facultyOverheadOutsideExpenses: 0 },
    { period: "2028", incomeAsPrinted: 1600, expensesAsPrinted: 900, netAsPrinted: 601,
      openingBalance: 500, carryBasis: "INCLUIDO", centralOverheadOutsideExpenses: 100, facultyOverheadOutsideExpenses: 0 },
  ],
};

describe("flujo oficial VRAF aplicado", () => {
  it("reconoce solamente una revisión documental y exige la identidad exacta", () => {
    expect(readAppliedMemo({ arbitrary: true }, identity)).toBeUndefined();
    expect(memoMatchesCohort(memo, { ...identity, academicVersion: "02" })).toBe(true);
    expect(() => readAppliedMemo({ kind: VRAF_REVISION_KIND, memo }, { ...identity, startSemester: 2 })).toThrow("identidad");
    expect(readAppliedMemo({ kind: VRAF_REVISION_KIND, memo }, identity)?.memoReference).toBe("5/2026");
  });

  it("consolida los montos impresos, incluye overhead separado una vez y no normaliza costos documentales", () => {
    const budget = { id: "pilot", officialMemo: memo, normalizeSharedCosts: true, manualItems: [] } as unknown as CohortBudget;
    expect(consolidateBudgets([budget], institutionalParameters)).toEqual([
      { year: 2027, grossIncome: 1100, grossExpenses: 600, normalizedExpenses: 600, duplicateAvoided: 0, netFlow: 500 },
      { year: 2028, grossIncome: 1600, grossExpenses: 1000, normalizedExpenses: 1000, duplicateAvoided: 0, netFlow: 601 },
    ]);
  });
});
