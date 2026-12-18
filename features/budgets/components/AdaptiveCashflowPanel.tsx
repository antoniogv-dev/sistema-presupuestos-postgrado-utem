"use client";

import { useMemo, useState } from "react";
import { formatCLP } from "@/lib/calculations/currency";
import { adaptiveCashflowReconciliation, adaptiveCashflowValues, buildAdaptiveCashflowColumns, type CashflowViewMode } from "@/lib/finance/cashflow-view";
import { incomeRows, costRows, type FlowField, type FlowRow } from "@/lib/finance/cashflow-rows";
import type { CohortBudget, BudgetResult, InstitutionalParameters } from "@/lib/calculations/types";

function enrollmentModeLabel(budget: CohortBudget): string {
  if (budget.enrollmentBillingMode === "SEMESTER") return "Matrícula semestral";
  if (budget.enrollmentBillingMode === "SINGLE_SPECIAL") return "Matrícula total / única";
  return "Matrícula anual";
}

function formatDifference(value: number): string {
  if (Math.abs(value) < 0.01) return "$0";
  return formatCLP(value);
}

export function AdaptiveCashflowPanel({ budget, result, parameters }: { budget: CohortBudget; result: BudgetResult; parameters:InstitutionalParameters }) {
  const [mode, setMode] = useState<CashflowViewMode>("ANNUAL");
  const [detail, setDetail] = useState(false);
  const [showZeros, setShowZeros] = useState(false);
  const context=useMemo(()=>({budget,parameters}),[budget,parameters]);
  const columns = useMemo(() => buildAdaptiveCashflowColumns(result, mode, context), [result, mode, context]);
  const reconciliation = useMemo(() => adaptiveCashflowReconciliation(result,context), [result, context]);
  const mainFields=new Set<FlowField>(["netTuitionIncome","recognizedEnrollmentFee","externalIncome","institutionalFinancing","otherIncome","totalIncome","academicHonoraria","nonAcademicHonoraria","otherExpenses","equipment","scholarshipsAndAid","centralOverhead","facultyOverhead","totalExpenses","netFlow","startingCarryover","accumulatedFlow"]);
  const visible=(row:FlowRow)=> (detail||mainFields.has(row.field)) && (showZeros||row.total||adaptiveCashflowValues(columns,row.field).some(value=>Math.abs(value)>=0.005)) && (!row.show||row.show(budget));
  const groups=[{label:"Ingresos",rows:incomeRows.filter(visible)},{label:"Egresos y resultado",rows:costRows.filter(visible)}];

  const semesterIncomeDiff = reconciliation.semesterIncome - reconciliation.annualIncome;
  const semesterExpenseDiff = reconciliation.semesterExpenses - reconciliation.annualExpenses;
  const semesterNetDiff = reconciliation.semesterNet - reconciliation.annualNet;
  const reconciled = Math.abs(semesterIncomeDiff) < 0.01 && Math.abs(semesterExpenseDiff) < 0.01 && Math.abs(semesterNetDiff) < 0.01;

  return <section className="panel" id="flujo-adaptable-v13">
    <div className="section-heading">
      <div><h2>Flujo presupuestario</h2><p>Ingresos y costos proyectados, no calendario de cobro ni de pago efectivo.</p></div>
      <div className="section-action-group" role="group" aria-label="Vista del presupuesto">
        {([{id:"SEMESTER",label:"Semestral"},{id:"ANNUAL",label:"Anual"},{id:"CYCLE",label:"Ciclo completo"}] as const).map(item=><button key={item.id} aria-pressed={mode===item.id} className={`button ${mode === item.id ? "primary" : "secondary"}`} type="button" onClick={() => setMode(item.id)}>{item.label}</button>)}
      </div>
    </div>

    <div className="summary-grid">
      <div><span>Ingresos del ciclo</span><strong>{formatCLP(reconciliation.annualIncome)}</strong></div>
      <div><span>Costos del ciclo</span><strong>{formatCLP(reconciliation.annualExpenses)}</strong></div>
      <div><span>Saldo final acumulado</span><strong>{formatCLP(result.finalAccumulatedFlow)}</strong></div>
    </div>
    <div className="section-action-group"><button type="button" className="button secondary" aria-pressed={detail} onClick={()=>setDetail(v=>!v)}>{detail?"Ver resumen":"Ver detalle de partidas"}</button>{detail&&<label className="cashflow-checkbox"><input type="checkbox" checked={showZeros} onChange={e=>setShowZeros(e.target.checked)}/> Mostrar partidas en cero</label>}</div>
    {mode === "SEMESTER" && <p className="muted">Los ingresos de arancel y matrícula respetan su calendario presupuestario. Docencia, tesis, becas e ingresos extraordinarios se distribuyen según los registros semestrales; los montos sólo anuales se reparten entre períodos activos. Se mantienen los totales anuales. {enrollmentModeLabel(budget)}.</p>}
    {detail&&<p className="muted">Las partidas indentadas son componentes de sus subtotales; las informativas no se suman nuevamente. Sólo la matrícula reconocida forma parte de los ingresos del programa.</p>}
    {!reconciled && <div className="notice warning" role="alert"><strong>Revisar conciliación</strong><p>Diferencias: ingresos {formatDifference(semesterIncomeDiff)} · egresos {formatDifference(semesterExpenseDiff)} · flujo neto {formatDifference(semesterNetDiff)}.</p></div>}

    <div className="table-wrap financial-flow cashflow-responsive">
      <table className="data-table financial-table cashflow-clean">
        <thead><tr><th>Concepto</th>{columns.map((column) => <th className="numeric" key={column.key}>{column.label}</th>)}</tr></thead>
        {groups.map(group=><tbody key={group.label}>
          <tr className="cashflow-group"><th colSpan={columns.length+1}>{group.label}</th></tr>
          {group.rows.map(row=>{
          const values = adaptiveCashflowValues(columns, row.field).map((value) => value * (row.sign ?? 1));
          const classes=[row.total?"total-row":"",row.informational?"cashflow-informational":"",!mainFields.has(row.field)?"cashflow-component":"",["totalIncome","totalExpenses","netFlow","accumulatedFlow"].includes(row.field)?"cashflow-key-total":""].filter(Boolean).join(" ");
          return <tr key={row.field} className={classes}>
            <th scope="row">{row.label}</th>
            {values.map((value, index) => <td className="numeric" key={columns[index]?.key ?? index}>{formatCLP(value)}</td>)}
          </tr>;
        })}</tbody>)}
      </table>
    </div>
    <small className="muted">{reconciled?"Conciliación correcta: las tres vistas conservan los totales del presupuesto.":"La conciliación requiere revisión."} Valores calculados con los cambios actuales, incluso si aún no se han guardado.</small>
  </section>;
}
