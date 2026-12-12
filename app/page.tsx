"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { KpiCard } from "@/components/KpiCard";
import { PageHeader } from "@/components/PageHeader";
import { StatusBadge } from "@/components/StatusBadge";
import { FinancialProfileChart } from "@/components/FinancialProfileChart";
import { calculateBudget } from "@/lib/calculations/budget-engine";
import { buildConsolidationGroups, detectPotentialDuplicateCosts } from "@/lib/calculations/consolidation";
import { formatCLP } from "@/lib/calculations/currency";
import type { CohortBudget, InstitutionalParameters } from "@/lib/calculations/types";
import { institutionalParameters as fallbackParameters } from "@/lib/demo-data";
import type { ApiBudgetRecord, ApiProgram } from "@/lib/mappers/budget-api";
import { responseBody, toBudget } from "@/lib/mappers/budget-api";

export default function HomePage() {
  const [budgets, setBudgets] = useState<CohortBudget[]>([]);
  const [programs, setPrograms] = useState<ApiProgram[]>([]);
  const [parameters, setParameters] = useState<InstitutionalParameters>(() => structuredClone(fallbackParameters));
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        const [budgetRecords, programRecords, parameterValues] = await Promise.all([
          responseBody<ApiBudgetRecord[]>(await fetch("/api/budgets", { cache: "no-store" })),
          responseBody<ApiProgram[]>(await fetch("/api/programs?includeInactive=1", { cache: "no-store" })),
          responseBody<InstitutionalParameters>(await fetch("/api/parameters", { cache: "no-store" })),
        ]);
        setBudgets(budgetRecords.map(toBudget));
        setPrograms(programRecords);
        setParameters(parameterValues);
      } catch (reason) {
        setMessage(reason instanceof Error ? reason.message : "No fue posible cargar el panel institucional.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const institutional = useMemo(
    () => buildConsolidationGroups(budgets, parameters).find((group) => group.id === "institutional-active"),
    [budgets, parameters],
  );
  const duplicateAlerts = useMemo(() => detectPotentialDuplicateCosts(budgets), [budgets]);
  const duplicateAvoided = institutional?.rows.reduce((acc, row) => acc + row.duplicateAvoided, 0) ?? 0;
  const recent = budgets.slice(0, 6);
  const activePrograms = programs.filter((program) => program.status === "ACTIVO").length;
  const activeBudgets = budgets.filter((budget) => ["En revisión", "Observado", "Aprobado"].includes(budget.status));
  const reviewPending = activeBudgets.filter((budget) => budget.workflowStage !== "FINALIZADO").length;
  const lastRow = institutional?.rows.at(-1);
  const finalResult = lastRow?.netFlow ?? 0;
  const pending = budgets.filter((budget) => ["Borrador", "Observado", "En revisión"].includes(budget.status));

  if (loading || message) return <AppShell><PageHeader eyebrow="Panel general" title="Control presupuestario de postgrado" description="Consulta de datos institucionales."/><section className="panel" role={message?"alert":"status"}>{message?<><h2>No se pudieron cargar los datos</h2><p>{message}</p><p>Los indicadores no están disponibles; este error no equivale a saldos en cero.</p><button className="button secondary" onClick={()=>window.location.reload()}>Reintentar</button></>:<p>Cargando datos institucionales…</p>}</section></AppShell>;

  return <AppShell>
    <PageHeader
      eyebrow="Panel general"
      title="Control presupuestario de postgrado"
      description="Visión ejecutiva de programas, cohortes, resultados y alertas financieras institucionales."
      actions={<Link className="button primary" href="/presupuestos"><span aria-hidden="true">＋</span> Nuevo presupuesto</Link>}
    />


    <section className="kpi-grid kpi-grid-five" aria-label="Indicadores principales">
      <KpiCard label="Programas activos" value={loading ? "…" : String(activePrograms)} detail={`${programs.length} programas registrados`} />
      <KpiCard label="Presupuestos activos" value={loading ? "…" : String(activeBudgets.length)} detail={`${reviewPending} en proceso de revisión`} />
      <KpiCard label="Ingresos consolidados" value={loading ? "…" : formatCLP(lastRow?.grossIncome ?? 0)} detail={lastRow ? `Año ${lastRow.year}` : "Sin información disponible"} tone="positive" />
      <KpiCard label="Egresos normalizados" value={loading ? "…" : formatCLP(lastRow?.normalizedExpenses ?? 0)} detail={`${formatCLP(duplicateAvoided)} de duplicidad evitada`} tone="warning" />
      <KpiCard label="Flujo consolidado" value={loading ? "…" : formatCLP(finalResult)} detail={lastRow ? `Resultado del año ${lastRow.year}` : "Sin flujo disponible"} tone={finalResult >= 0 ? "positive" : "negative"} />
    </section>

    <section className="panel"><div className="panel-title"><div><h2>Pendientes de gestión</h2><p>Presupuestos por completar, revisar o corregir. La acción disponible depende del rol asignado.</p></div><Link href="/versiones">Versiones y aprobaciones</Link></div>
      {pending.length ? <ul className="budget-pending-list">{pending.slice(0, 8).map(budget => <li key={budget.id}><Link href={`/presupuestos?budget=${encodeURIComponent(budget.id)}`}>{budget.program.code} · {budget.cohortName}</Link><StatusBadge status={budget.status}/><small>{budget.status === "Borrador" ? "Completar formulación" : budget.status === "Observado" ? "Revisar observaciones" : "Consultar etapa de revisión"}</small></li>)}</ul> : <p>{loading ? "Cargando…" : "Sin pendientes registrados."}</p>}
    </section>
    <div className="dashboard-grid premium-dashboard-grid">
      <section className="panel span-2 recent-budget-panel">
        <div className="panel-title"><div><span className="panel-kicker">ACTIVIDAD</span><h2>Presupuestos recientes</h2><p>Seguimiento de las últimas cohortes persistidas en Cloudflare D1.</p></div><Link href="/presupuestos">Ver todos</Link></div>
        <div className="table-wrap"><table className="data-table"><thead><tr><th>Programa y cohorte</th><th>Periodo</th><th>Estado</th><th>Versión</th><th className="numeric">Resultado final</th></tr></thead><tbody>
          {recent.length ? recent.map((budget) => {
            const result = calculateBudget(budget, parameters);
            return <tr key={budget.id}><td><Link href={`/presupuestos?budget=${encodeURIComponent(budget.id)}`}><strong>{budget.program.code}</strong></Link><small>{budget.cohortName}</small></td><td>{budget.startYear}-{budget.startSemester} · {budget.durationSemesters} sem.</td><td><StatusBadge status={budget.status} /></td><td>Versión {budget.programVersionLabel}<small>Revisión R{budget.version}</small></td><td className={`numeric ${result.finalAccumulatedFlow >= 0 ? "positive-text" : "negative-text"}`}>{formatCLP(result.finalAccumulatedFlow)}</td></tr>;
          }) : <tr><td colSpan={5}>{loading ? "Cargando presupuestos…" : "No existen presupuestos registrados."}</td></tr>}
        </tbody></table></div>
      </section>

      <aside className="panel management-card">
        <div className="panel-title"><div><span className="panel-kicker">CONTROL</span><h2>Alertas de gestión</h2><p>Situaciones que requieren atención.</p></div></div>
        <div className="alert-list premium-alert-list">
          {duplicateAlerts.length ? <article><span className="alert-symbol warning">!</span><div><strong>{duplicateAlerts.length} posible(s) duplicidad(es)</strong><p>Revise costos coincidentes antes del cierre.</p></div></article> : <article><span className="alert-symbol success">✓</span><div><strong>Sin duplicidades evidentes</strong><p>Los costos compartidos no presentan alertas.</p></div></article>}
          {reviewPending ? <article><span className="alert-symbol info">↗</span><div><strong>{reviewPending} presupuesto(s) en proceso</strong><p>Existen versiones pendientes de finalizar su circuito.</p></div></article> : <article><span className="alert-symbol success">✓</span><div><strong>Flujo de revisión al día</strong><p>No hay presupuestos pendientes en etapas activas.</p></div></article>}
          <article><span className="alert-symbol neutral">$</span><div><strong>{formatCLP(duplicateAvoided)} normalizados</strong><p>Duplicidad evitada en el consolidado activo.</p></div></article>
        </div>
      </aside>
    </div>

    <section className="panel financial-engine-panel analytics-main"><div className="panel-title"><div><h2>Ingresos y egresos institucionales</h2><p>Comparación anual de presupuestos activos.</p></div><Link href="/consolidado">Ver consolidado</Link></div><FinancialProfileChart rows={institutional?.rows ?? []}/></section>
  </AppShell>;
}
