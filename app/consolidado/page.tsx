"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { ProgramExercise } from "@/features/programs/components/ProgramExercise";
import { AppShell } from "@/components/AppShell";
import { KpiCard } from "@/components/KpiCard";
import { PageHeader } from "@/components/PageHeader";
import { buildConsolidationGroups, budgetsForConsolidationGroup, detectPotentialDuplicateCosts } from "@/lib/calculations/consolidation";
import { formatCLP } from "@/lib/calculations/currency";
import { calculateBudget } from "@/lib/calculations/budget-engine";
import type { CohortBudget, InstitutionalParameters } from "@/lib/calculations/types";
import { institutionalParameters as fallbackParameters } from "@/lib/demo-data";
import { downloadConsolidationXlsx } from "@/lib/export/download";
import type { ApiBudgetRecord } from "@/lib/mappers/budget-api";
import { responseBody, toBudget } from "@/lib/mappers/budget-api";

export default function ConsolidatedPage() {
  const programMode = usePathname() === "/consolidado-programa";
  const [budgets, setBudgets] = useState<CohortBudget[]>([]);
  const [parameters, setParameters] = useState<InstitutionalParameters>(() => structuredClone(fallbackParameters));
  const [groupId, setGroupId] = useState("institutional-approved");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError,setLoadError]=useState("");

  useEffect(() => {
    const program = new URLSearchParams(window.location.search).get("program");
    if (program) setGroupId(`program-approved-${program}`);
    void (async () => {
      try {
        const [budgetRecords, parameterValues] = await Promise.all([
          responseBody<ApiBudgetRecord[]>(await fetch("/api/budgets", { cache: "no-store" })),
          responseBody<InstitutionalParameters>(await fetch("/api/parameters", { cache: "no-store" })),
        ]);
        setBudgets(budgetRecords.map(toBudget));
        setParameters(parameterValues);
      } catch (reason) {
        setLoadError(reason instanceof Error ? reason.message : "No fue posible cargar el consolidado institucional.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const groups = useMemo(() => buildConsolidationGroups(budgets, parameters), [budgets, parameters]);
  const principal = groups.filter((candidate) => candidate.kind !== "PROGRAM");
  const programs = groups.filter((candidate) => candidate.kind === "PROGRAM");
  const group = programMode
    ? programs.find((candidate) => candidate.id === groupId) ?? programs.find((candidate) => candidate.scope === "APPROVED" && candidate.budgetCount > 0) ?? programs[0]
    : groups.find((candidate) => candidate.id === groupId) ?? groups.find((candidate) => candidate.id === "institutional-approved") ?? groups[0];

  const selectedBudgets = useMemo(() => group ? budgetsForConsolidationGroup(budgets, group) : [], [budgets, group]);

  const cohortDetails = useMemo(() => selectedBudgets
    .slice().sort((a, b) => a.startYear - b.startYear || a.startSemester - b.startSemester || a.programVersionLabel.localeCompare(b.programVersionLabel, "es"))
    .map((budget) => ({ budget, flows: calculateBudget(budget, parameters).annualFlows })), [selectedBudgets, parameters]);

  if(loading||loadError)return <AppShell><PageHeader eyebrow="Consolidación" title="Consolidado institucional" description="Consulta del ejercicio presupuestario."/><section className="panel" role={loadError?"alert":"status"}>{loadError?<><h2>No se pudieron cargar los datos</h2><p>{loadError}</p><p>Los totales y las exportaciones se mantienen indisponibles hasta recuperar la consulta.</p><button className="button secondary" onClick={()=>window.location.reload()}>Reintentar</button></>:<p>Cargando datos…</p>}</section></AppShell>;

  if (!group) {
    return <AppShell><PageHeader eyebrow="Consolidación" title={programMode ? "Presupuesto consolidado por programa" : "Consolidado institucional"} description="No existen presupuestos para consolidar." />{message ? <div className="notice warning"><p>{message}</p></div> : null}<section className="panel"><p>{loading ? "Cargando…" : "No existen presupuestos elegibles para esta vista."}</p></section></AppShell>;
  }

  const income = group.rows.reduce((acc, row) => acc + row.grossIncome, 0);
  const normalizedExpenses = group.rows.reduce((acc, row) => acc + row.normalizedExpenses, 0);
  const avoided = group.rows.reduce((acc, row) => acc + row.duplicateAvoided, 0);
  const duplicateAlerts = detectPotentialDuplicateCosts(selectedBudgets);

  function exportConsolidated() {
    try {
      downloadConsolidationXlsx(group);
      setMessage(`Se generó el consolidado “${group.label}” en formato Excel.`);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "No fue posible exportar el consolidado.");
    }
  }

  return <AppShell>
    <PageHeader eyebrow={programMode ? "Presupuesto consolidado por programa" : "Consolidación"} title={group.label} description={group.scope === "APPROVED" ? "Consolidado formal: incluye exclusivamente presupuestos aprobados. Los borradores, observados, en revisión y reemplazados quedan fuera." : "Consolidado de gestión: incluye presupuestos en revisión, observados y aprobados. Los borradores y reemplazados quedan fuera."} actions={<button className="button secondary" type="button" disabled={!group.rows.length} onClick={exportConsolidated}>Exportar consolidado</button>} />
    {message ? <div className="notice info"><p>{message}</p></div> : null}
    <ProgramExercise budgets={budgets} parameters={parameters} key={group.id} initialScope={group.scope==="APPROVED"?"APPROVED":"WORK"} programId={group.kind==="PROGRAM"?(selectedBudgets[0]?.program.id??group.id.replace(/^program-(approved-)?/,"")):undefined} />
    <h2>Consolidación histórica del horizonte completo</h2><p>Vista anterior con normalización histórica de costos compartidos, conservada sin alterar sus reglas.</p>
    <section className="panel"><div className="panel-title"><div><h2>{programMode ? "Presupuesto consolidado por programa" : "Vista de consolidación"}</h2><p>{programMode ? "Seleccione un programa y su alcance para consultar el flujo financiero consolidado y el detalle de las cohortes incluidas." : "Seleccione el consolidado institucional aprobado, el consolidado activo o una agrupación específica. Ninguna vista activa incorpora borradores."}</p></div></div>{!programMode && <div className="consolidation-tabs" role="tablist" aria-label="Consolidados institucionales">{principal.map((item) => <button className="button secondary" role="tab" type="button" aria-selected={group.id === item.id} onClick={() => setGroupId(item.id)} key={item.id}>{item.label}</button>)}</div>}<div className="notice info consolidation-scope-note"><strong>Regla de estados</strong><p><b>Aprobados:</b> sólo estado Aprobado. <b>Activos:</b> En revisión + Observado + Aprobado. Borrador y Reemplazado nunca se suman.</p></div><label>Consolidado por programa (activos o aprobados)<select value={group.kind === "PROGRAM" ? group.id : ""} onChange={(event) => event.target.value && setGroupId(event.target.value)}><option value="" disabled={programMode}>Seleccione un programa</option>{programs.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label></section>
    <section className="kpi-grid"><KpiCard label="Presupuestos incluidos" value={String(group.budgetCount)} detail={group.label} /><KpiCard label="Ingresos consolidados" value={formatCLP(income)} detail="Total del horizonte visible" /><KpiCard label="Duplicidad evitada" value={formatCLP(avoided)} detail="Costos compartidos normalizados" tone="positive" /><KpiCard label="Resultado neto" value={formatCLP(income-normalizedExpenses)} detail="Flujo consolidado" tone={income-normalizedExpenses >= 0 ? "positive" : "negative"} /></section>
    {duplicateAlerts.length > 0 && <section className="panel duplicate-alerts" aria-labelledby="duplicate-alert-title"><div className="panel-title"><div><h2 id="duplicate-alert-title">Posibles duplicidades</h2><p>Coincidencias por programa, año, categoría y nombre del costo.</p></div></div>{duplicateAlerts.map((alert) => <article key={alert.key}><strong>{alert.name} · {alert.year}</strong><p>{alert.message} {alert.allMarkedShared ? "Está marcado como compartido y será normalizado cuando corresponda." : "Revise si debe marcarse como compartido."}</p></article>)}</section>}
    <section className="panel"><div className="table-wrap"><table className="data-table"><thead><tr><th>Año</th><th className="numeric">Ingresos</th><th className="numeric">Egresos brutos</th><th className="numeric">Egresos normalizados</th><th className="numeric">Duplicidad evitada</th><th className="numeric">Flujo neto</th></tr></thead><tbody>{group.rows.length ? group.rows.map((row) => <tr key={row.year}><th>{row.year}</th><td className="numeric">{formatCLP(row.grossIncome)}</td><td className="numeric">{formatCLP(row.grossExpenses)}</td><td className="numeric">{formatCLP(row.normalizedExpenses)}</td><td className="numeric positive-text">{formatCLP(row.duplicateAvoided)}</td><td className={`numeric ${row.netFlow >= 0 ? "positive-text" : "negative-text"}`}>{formatCLP(row.netFlow)}</td></tr>) : <tr><td colSpan={6}>{loading ? "Cargando…" : "No existen presupuestos en esta agrupación."}</td></tr>}</tbody></table></div></section>
    {group.kind === "PROGRAM" && <section className="panel">
      <div className="panel-title"><div><h2>Versiones y cohortes incluidas</h2><p>Detalle anual de cada cohorte del programa. Los montos individuales se muestran antes de normalizar los costos compartidos; el consolidado superior presenta ese ajuste por separado.</p></div></div>
      <div className="table-wrap"><table className="data-table"><thead><tr><th>Versión académica</th><th>Cohorte de inicio</th><th>Revisión interna</th><th>Estado</th><th>Año presupuestario</th><th className="numeric">Ingresos</th><th className="numeric">Costos y gastos</th><th className="numeric">Flujo neto</th></tr></thead><tbody>
        {cohortDetails.flatMap(({ budget, flows }) => flows.map((flow) => <tr key={`${budget.id}-${flow.year}`}><td>{budget.programVersionLabel}</td><td>{budget.startYear}-{budget.startSemester}S</td><td>R{budget.version}</td><td>{budget.status}</td><td>{flow.year}</td><td className="numeric">{formatCLP(flow.totalIncome)}</td><td className="numeric">{formatCLP(flow.totalExpenses)}</td><td className="numeric">{formatCLP(flow.netFlow)}</td></tr>))}
        {!cohortDetails.length && <tr><td colSpan={8}>No existen cohortes para el estado seleccionado.</td></tr>}
      </tbody></table></div>
    </section>}
    <section className="panel"><div className="panel-title"><div><h2>Regla aplicada</h2><p>No duplicidad de costos compartidos por programa.</p></div></div><div className="explanation-grid"><div><strong>Clave de normalización</strong><p>Programa + año + tipo de costo compartido.</p></div><div><strong>Programas académicos</strong><p>Doctorados y magísteres académicos, ambos sin overhead en el cálculo.</p></div><div><strong>Programas profesionales</strong><p>Magísteres profesionales con evaluación de viabilidad.</p></div></div></section>
  </AppShell>;
}
