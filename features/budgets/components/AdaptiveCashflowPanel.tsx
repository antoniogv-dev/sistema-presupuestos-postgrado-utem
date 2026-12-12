"use client";

import { useMemo, useState } from "react";
import { formatCLP } from "@/lib/calculations/currency";
import { adaptiveCashflowReconciliation, adaptiveCashflowValues, buildAdaptiveCashflowColumns, type CashflowViewMode } from "@/lib/finance/cashflow-view";
import type { CohortBudget, BudgetResult } from "@/lib/calculations/types";

const V13_RELEASE = "v13.0.0";

type FlowField = Parameters<typeof adaptiveCashflowValues>[1];

type FlowRow = {
  label: string;
  field: FlowField;
  sign?: -1 | 1;
  total?: boolean;
  show?: (budget: CohortBudget) => boolean;
};

const incomeRows: FlowRow[] = [
  { label: "Matrícula bruta", field: "grossEnrollmentFee" },
  { label: "Descuentos matrícula", field: "enrollmentDiscounts", sign: -1 },
  { label: "Matrícula reconocida (ingreso del programa)", field: "recognizedEnrollmentFee" },
  { label: "Arancel bruto", field: "grossTuition" },
  { label: "Descuentos arancel", field: "discounts", sign: -1 },
  { label: "Beca interna de arancel", field: "internalTuitionScholarships", sign: -1, show: (budget) => budget.scholarshipsEnabled },
  { label: "Incobrabilidad", field: "badDebt", sign: -1 },
  { label: "Ingresos externos", field: "externalIncome" },
  { label: "Financiamiento institucional", field: "institutionalFinancing" },
  { label: "Otros ingresos", field: "otherIncome" },
  { label: "INGRESOS TOTAL", field: "totalIncome", total: true },
];

const costRows: FlowRow[] = [
  { label: "Docencia presencial/directa", field: "directTeachingCost", sign: -1 },
  { label: "Docencia sincrónica", field: "synchronousTeachingCost", sign: -1 },
  { label: "Docencia asincrónica", field: "asynchronousTeachingCost", sign: -1 },
  { label: "Ahorro por asignaturas compartidas", field: "sharedCourseSavings" },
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
  { label: "Becas de manutención", field: "maintenanceScholarships", sign: -1, show: (budget) => budget.scholarshipsEnabled },
  { label: "BECAS Y AYUDAS", field: "scholarshipsAndAid", sign: -1, total: true, show: (budget) => budget.scholarshipsEnabled },
  { label: "OTROS GASTOS", field: "otherExpenses", sign: -1, total: true },
  { label: "Base de overhead", field: "overheadBase" },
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

export function AdaptiveCashflowPanel({ budget, result }: { budget: CohortBudget; result: BudgetResult }) {
  const [mode, setMode] = useState<CashflowViewMode>("SEMESTER");
  const columns = useMemo(() => result ? buildAdaptiveCashflowColumns(result, mode) : [], [result, mode]);
  const reconciliation = useMemo(() => result ? adaptiveCashflowReconciliation(result) : null, [result]);
  const modeRows = budget ? [...incomeRows, ...costRows].filter((row) => !row.show || row.show(budget)) : [];

  const semesterIncomeDiff = reconciliation ? reconciliation.semesterIncome - reconciliation.annualIncome : 0;
  const semesterExpenseDiff = reconciliation ? reconciliation.semesterExpenses - reconciliation.annualExpenses : 0;
  const semesterNetDiff = reconciliation ? reconciliation.semesterNet - reconciliation.annualNet : 0;
  const reconciled = Math.abs(semesterIncomeDiff) < 0.01 && Math.abs(semesterExpenseDiff) < 0.01 && Math.abs(semesterNetDiff) < 0.01;

  return <section className="panel" id="flujo-adaptable-v13">
    <div className="section-heading">
      <div><span className="section-number">V13</span><h2>Flujo adaptable</h2><p>Vista del presupuesto actual, incluidos los cambios locales sin guardar.</p></div>
      <div className="section-action-group" role="group" aria-label="Vista del presupuesto">
        <button className={`button ${mode === "SEMESTER" ? "primary" : "secondary"}`} type="button" onClick={() => setMode("SEMESTER")}>Semestral</button>
        <button className={`button ${mode === "ANNUAL" ? "primary" : "secondary"}`} type="button" onClick={() => setMode("ANNUAL")}>Anual</button>
        <button className={`button ${mode === "CYCLE" ? "primary" : "secondary"}`} type="button" onClick={() => setMode("CYCLE")}>Ciclo completo</button>
      </div>
    </div>

    <div className="summary-grid">
      <div><span>Versión</span><strong>{V13_RELEASE}</strong></div>
      <div><span>Duración</span><strong>{budget.durationSemesters} semestres</strong></div>
      <div><span>Modalidad matrícula</span><strong>{enrollmentModeLabel(budget)}</strong></div>
      <div><span>Saldo final</span><strong>{formatCLP(result.finalAccumulatedFlow)}</strong></div>
    </div>

    <div className={`notice ${reconciled ? "success" : "warning"}`}>
      <strong>{reconciled ? "Conciliación correcta" : "Revisar conciliación"}</strong>
      <p>Semestral = Anual = Ciclo en el resultado acumulado. Diferencias: ingresos {formatDifference(semesterIncomeDiff)} · egresos {formatDifference(semesterExpenseDiff)} · flujo neto {formatDifference(semesterNetDiff)}.</p>
    </div>
    {mode === "SEMESTER" ? <div className="notice info"><p>Los ingresos de arancel y matrícula provienen del ledger semestral real. Los parámetros que hoy existen únicamente a nivel anual —por ejemplo parte del staff y ciertos gastos— se distribuyen proporcionalmente entre los semestres activos sólo para esta vista; su monto anual original no se modifica.</p></div> : null}

    <div className="table-wrap financial-flow">
      <table className="data-table financial-table">
        <thead><tr><th>Concepto</th>{columns.map((column) => <th className="numeric" key={column.key}>{column.label}</th>)}</tr></thead>
        <tbody>{modeRows.map((row) => {
          const values = adaptiveCashflowValues(columns, row.field).map((value) => value * (row.sign ?? 1));
          return <tr key={`${row.field}-${row.label}`} className={row.total ? "total-row" : undefined}>
            <th>{row.label}</th>
            {values.map((value, index) => <td className="numeric" key={`${row.field}-${columns[index]?.key ?? index}`}>{formatCLP(value)}</td>)}
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}
