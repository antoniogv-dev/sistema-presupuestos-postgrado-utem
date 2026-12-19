import type { ProgramType } from "../calculations/types";
import { costRows, incomeRows, type FlowField, type FlowRow } from "./cashflow-rows";
import { extraIncomeRows, extraCostRows } from "./memo-line-fields";
import type { documentedYear, documentedProgramRows } from "./documented-program-balance";

type DocumentedRow = ReturnType<typeof documentedProgramRows>[number];
type Cell = { amount: number | null; note?: string };
type MatrixRow = { id: string; label: string; total?: boolean; informational?: boolean; cells: Cell[]; consolidated: number | null };
const staffCell = (row: DocumentedRow, field: "direction" | "assistance" | "tutoring"): Cell => {
  const staff = row.flow.detail?.staff[field];
  return { amount: staff?.amount ?? null, note: staff?.note ? (staff.shared ? "Prorrateo documentado. " : "") + staff.note : undefined };
};
function documentedAmount(row: DocumentedRow, field: FlowField): Cell {
  switch (field) {
    case "totalIncome": return { amount: row.operating?.income ?? null };
    case "totalExpenses": return { amount: row.expenses };
    case "netFlow": return { amount: row.operating?.net ?? null };
    case "startingCarryover": return { amount: row.includedCarry };
    case "accumulatedFlow": return { amount: row.flow.netAsPrinted };
    case "centralOverhead": return { amount: row.flow.detail?.central ?? (row.flow.centralOverheadOutsideExpenses || null) };
    case "facultyOverhead": return { amount: row.flow.detail?.faculty ?? (row.flow.facultyOverheadOutsideExpenses || null) };
    case "direction": return staffCell(row, "direction");
    case "assistance": return staffCell(row, "assistance");
    default: return { amount: row.flow.lineItems?.[field] ?? null };
  }
}
export function documentedCashflowMatrix(year: NonNullable<ReturnType<typeof documentedYear>>, type: ProgramType) {
  const professional = type === "MAGISTER_PROFESIONAL";
  const make = (definition: Pick<FlowRow,"label"|"total"|"informational"|"sign">, id: string, get: (row: DocumentedRow)=>Cell): MatrixRow => {
    const cells = year.cohortRows.map(row=> {
      const cell = get(row);
      return { ...cell, amount: cell.amount === null ? null : (cell.amount * (definition.sign ?? 1) || 0) };
    });
    return { id, label: definition.label, total: definition.total, informational: definition.informational, cells,
      consolidated: cells.every(cell=>cell.amount!==null) ? cells.reduce((sum,cell)=>sum+(cell.amount ?? 0),0) : null };
  };
  const standard = (row: FlowRow, label = row.label) => make({ ...row, label },row.field,entry=>documentedAmount(entry,row.field));
  const income = incomeRows.flatMap(row=>row.field==="totalIncome" ? [
    ...extraIncomeRows.map(extra=>make(extra,extra.field,entry=>({amount:entry.flow.lineItems?.[extra.field]??null}))).filter(line=>line.cells.some(cell=>cell.amount!==null)),
    standard(row,"TOTAL INGRESOS DEL EJERCICIO"),
  ] : [standard(row)]);
  if (year.income === null) income.push(make({label:"Ingresos impresos en los memorándums (informativos)",informational:true},"printedIncome",row=>({amount:row.flow.incomeAsPrinted})));
  const expenses: MatrixRow[] = [];
  const results: MatrixRow[] = [];
  for (const row of costRows) {
    if (row.field==="netFlow") {
      results.push(standard(row,"RESULTADO DEL EJERCICIO"));
    } else if (row.field==="startingCarryover" || row.field==="accumulatedFlow") {
      if(professional) results.push(standard(row,row.field==="accumulatedFlow"?"SALDO FINAL SEGÚN MEMO":row.label));
    } else {
      if(row.field==="directTeachingCost") {
        expenses.push(...extraCostRows.slice(0,3).map(extra=>make({...extra,sign:-1},extra.field,entry=>({amount:entry.flow.lineItems?.[extra.field]??null}))).filter(line=>line.cells.some(cell=>cell.amount!==null)));
      }
      if(row.field==="overheadBase") {
        expenses.push(...extraCostRows.slice(3).map(extra=>make({...extra,sign:-1},extra.field,entry=>({amount:entry.flow.lineItems?.[extra.field]??null}))).filter(line=>line.cells.some(cell=>cell.amount!==null)));
        expenses.push(make({label:"Costos y gastos sin overhead",sign:-1,total:true},"costsBeforeOverhead",entry=>({amount:entry.costs})));
      }
      expenses.push(standard(row));
      if(row.field==="assistance") expenses.push(make({label:"Tutoría académica / Canvas",sign:-1},"tutoring",entry=>staffCell(entry,"tutoring")));
    }
  }
  return [{ id:"income", label:"Ingresos", rows:income },{ id:"expense", label:"Costos y gastos", rows:expenses },{ id:"result", label:"Resultado", rows:results }] as const;
}
