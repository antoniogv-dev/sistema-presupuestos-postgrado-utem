import { operatingAmounts, type StoredMemo } from "./approved-memo-ledger";

export function documentedProgramRows(entries: StoredMemo[]) {
  return entries.flatMap(({ snapshot }) => snapshot.flows.map(flow => {
    const operating = operatingAmounts(flow);
    const expenses = flow.expensesAsPrinted + flow.centralOverheadOutsideExpenses + flow.facultyOverheadOutsideExpenses;
    const overhead = flow.detail ? flow.detail.central + flow.detail.faculty : null;
    const includedCarry = flow.carryBasis === "INCLUIDO" ? flow.openingBalance : flow.carryBasis === "EXCLUIDO" ? 0 : null;
    return {
      snapshot, flow, year: Number(flow.period.slice(0, 4)),
      operating, expenses, overhead, costs: overhead === null ? null : expenses - overhead, includedCarry,
      rounding: flow.netAsPrinted - (flow.incomeAsPrinted - expenses),
    };
  })).sort((a,b) => a.year-b.year || a.snapshot.startYear-b.snapshot.startYear ||
    a.snapshot.startSemester-b.snapshot.startSemester || a.snapshot.academicVersion.localeCompare(b.snapshot.academicVersion, "es", { numeric:true }));
}

export function documentedYear(rows: ReturnType<typeof documentedProgramRows>, year: number) {
  const cohortRows = rows.filter(row => row.year === year);
  if (!cohortRows.length) return null;
  const sum = (get: (row: (typeof cohortRows)[number]) => number) => cohortRows.reduce((total, row) => total + get(row), 0);
  const ops = cohortRows.every(row => row.operating !== null);
  const completeOverhead = cohortRows.every(row => row.overhead !== null);
  return {
    cohortRows, 
    income: ops ? sum(row=>row.operating!.income) : null,
    includedCarry: ops ? sum(row=>row.includedCarry!) : null,
    costs: completeOverhead ? sum(row=>row.costs!) : null,
    overhead: completeOverhead ? sum(row=>row.overhead!) : null,
    expenses: sum(row=>row.expenses),
    net: ops ? sum(row=>row.operating!.net) : null,
    cash: sum(row=>row.flow.netAsPrinted),
    rounding: sum(row=>row.rounding),
  };
}
