"use client";

import { useMemo, useState } from "react";
import { formatCLP } from "@/lib/calculations/currency";
import { adaptiveCashflowReconciliation, adaptiveCashflowValues, buildAdaptiveCashflowColumns, type CashflowViewMode } from "@/lib/finance/cashflow-view";
import type { CohortBudget, BudgetResult, InstitutionalParameters } from "@/lib/calculations/types";

type FlowField = Parameters<typeof adaptiveCashflowValues>[1];

type FlowRow = {
  label: string;
  field: FlowField;
  sign?: -1 | 1;
  total?: boolean;
  informational?: boolean;
  show?: (budget: CohortBudget) => boolean;
};

const incomeRows: FlowRow[] = [
  { label: "Matrícula bruta (informativa)", field: "grossEnrollmentFee", informational: true },
  { label: "Descuentos matrícula (informativos)", field: "enrollmentDiscounts", sign: -1, informational: true },
  { label: "Matrícula reconocida (ingreso del programa)", field: "recognizedEnrollmentFee" },
  { label: "Arancel neto esperado", field: "netTuitionIncome", total: true },
  { label: "Arancel bruto (componente)", field: "grossTuition" },
  { label: "Descuentos arancel", field: "discounts", sign: -1 },
  { label: "Beca interna de arancel", field: "internalTuitionScholarships", sign: -1, show: (budget) => budget.scholarshipsEnabled },
  { label: "Incobrabilidad", field: "badDebt", sign: -1 },
  { label: "Ingresos externos", field: "externalIncome" },
  { label: "Financiamiento institucional", field: "institutionalFinancing" },
  { label: "Otros ingresos", field: "otherIncome" },
  { label: "INGRESOS TOTAL", field: "totalIncome", total: true },
];

const costRows: FlowRow[] = [
  { label: "Docencia total", field: "directTeachingCost", sign: -1 },
  { label: "Ahorro por asignaturas compartidas (ya aplicado)", field: "sharedCourseSavings", informational: true },
  { label: "Horas docentes de reemplazo", field: "replacementTeachingCost", sign: -1 },
  { label: "Guía de tesis", field: "thesisGuidanceCost", sign: -1 },
  { label: "HONORARIOS ACADÉMICOS", field: "academicHonoraria", sign: -1, total: true },
  { label: "Dirección", field: "direction", sign: -1 },
  { label: "Asistencia de dirección", field: "assistance", sign: -1 },
  { label: "Otros honorarios no académicos", field: "otherNonAcademicHonoraria", sign: -1 },
  { label: "HONORARIOS NO ACADÉMICOS", field: "nonAcademicHonoraria", sign: -1, total: true },
  { label: "Gastos operacionales / bienes y servicios", field: "operational", sign: -1 },
  { label: "Software y licencias", field: "software", sign: -1 },
  { label: "Difusión", field: "diffusion", sign: -1 },
  { label: "Congresos y pasantías", field: "congressesInternships", sign: -1 },
  { label: "Libros y publicaciones", field: "booksPublications", sign: -1 },
  { label: "Pasajes y fletes", field: "travelFreight", sign: -1 },
  { label: "Viáticos", field: "perDiem", sign: -1 },
  { label: "Alimentos y bebidas", field: "foodBeverages", sign: -1 },
  { label: "Otros costos y gastos", field: "otherCosts", sign: -1 },
  { label: "Equipamiento", field: "equipment", sign: -1 },
  { label: "Becas de manutención (incluidas en becas y ayudas)", field: "maintenanceScholarships", sign: -1, informational: true },
  { label: "BECAS Y AYUDAS", field: "scholarshipsAndAid", sign: -1, total: true },
  { label: "OTROS GASTOS", field: "otherExpenses", sign: -1, total: true },
  { label: "Base de overhead (informativa)", field: "overheadBase", informational: true },
  { label: "Overhead central", field: "centralOverhead", sign: -1 },
  { label: "Overhead facultad", field: "facultyOverhead", sign: -1 },
  { label: "TOTAL COSTOS Y GASTOS", field: "totalExpenses", sign: -1, total: true },
  { label: "FLUJO NETO", field: "netFlow", total: true },
  { label: "Arrastre inicial", field: "startingCarryover" },
  { label: "SALDO FINAL ACUMULADO", field: "accumulatedFlow", total: true },
];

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
