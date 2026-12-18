"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ProgramType } from "@/lib/calculations/types";
import { formatCLP } from "@/lib/calculations/currency";
import { STAFF, type StoredMemo } from "@/lib/finance/approved-memo-ledger";
import { documentedProgramRows, documentedYear, isAcademicProgram } from "@/lib/finance/documented-program-balance";

type Result = { programCode: string; entries: StoredMemo[]; error?: string };
const money = (value: number | null | undefined) => value == null ? "Sin desglose" : formatCLP(value);
const cohort = ({snapshot}: ReturnType<typeof documentedProgramRows>[number]) =>
  `${snapshot.startYear}-${snapshot.startSemester}S · Versión ${snapshot.academicVersion}`;
const rowKey = ({snapshot,flow}: ReturnType<typeof documentedProgramRows>[number]) =>
  JSON.stringify([snapshot.startYear,snapshot.startSemester,snapshot.academicVersion,flow.period]);

export function ProgramMemoReference({ programCode, programType, approvedProjectionUrl }: { programCode: string; programType: ProgramType; approvedProjectionUrl?: string }) {
  const [result, setResult] = useState<Result>();
  const [year, setYear] = useState<number>();
  useEffect(() => {
    if (!programCode) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const params = new URLSearchParams({ program: programCode });
        const response = await fetch(`/api/presupuestos-historicos?${params}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("No fue posible consultar los memorándums para este programa.");
        const { entries } = await response.json() as { entries: StoredMemo[] };
        if (!controller.signal.aborted) setResult({ programCode, entries });
      } catch {
        if (!controller.signal.aborted) setResult({ programCode, entries: [], error: "No fue posible cargar el consolidado respaldado por VRAF. No confundas este error con la falta de respaldos." });
      }
    })();
    return () => controller.abort();
  }, [programCode]);

  if (!programCode) return null;
  const shown = result?.programCode === programCode ? result : null;
  const academic = isAcademicProgram(programType);
  const professional = programType === "MAGISTER_PROFESIONAL";
  const rows = documentedProgramRows(shown?.entries ?? [], programType);
  const current = new Date().getFullYear();
  const years = [...new Set([current, current+1, ...(year ? [year] : []), ...rows.map(row => row.year)])].sort((a,b)=>b-a);
  const selected = year ?? current+1;
  const totals = documentedYear(rows,selected);
  const useMemoIncome = totals !== null && totals.income === null;
  const printedIncome = totals?.cohortRows.reduce((sum, row) => sum + row.flow.incomeAsPrinted, 0);
  return <section className="panel" aria-labelledby="memo-reference-title">
    <h2 id="memo-reference-title">Consolidado anual respaldado por VRAF</h2>
    <label>Ejercicio presupuestario <select value={selected} onChange={e=>setYear(Number(e.target.value))}>
      {years.map(y=><option key={y} value={y}>{y}</option>)}
    </select></label>
    <p>Incluye las cohortes con flujos documentados en el ejercicio, aunque hayan comenzado antes. No suma borradores ni acredita disponibilidad efectiva.</p>
    {academic && <p><strong>Programa académico:</strong> resultado anual, sin arrastre de ejercicios anteriores.</p>}
    {professional && <p><strong>Magíster profesional:</strong> el saldo anterior se muestra por separado cuando está documentado.</p>}
    {!shown ? <p role="status">Cargando memorándums…</p> : shown.error ? <p role="alert">{shown.error}</p> : !totals ?
      <div className="notice warning"><strong>Sin flujo respaldado en {selected}</strong><p>No hay memorándums registrados para este programa y ejercicio. Esto no equivale a un presupuesto de $0.</p></div> :
      <>
        <p><strong>{new Set(totals.cohortRows.map(({snapshot})=>JSON.stringify([snapshot.startYear,snapshot.startSemester,snapshot.academicVersion]))).size} cohortes con respaldo en {selected}.</strong> Sólo se muestran los flujos cargados.</p>
        <p><strong>{academic ? "Resultado documentado del ejercicio" : "Resultado del ejercicio sin arrastre"}: {money(totals.net)}</strong>
          {totals.net !== null ? (totals.net < 0 ? " · Déficit" : totals.net > 0 ? " · Superávit" : " · Equilibrio") : " · No evaluable sin conocer el arrastre"}.</p>
        {professional && <p>Suma de saldos finales impresos: <strong>{money(totals.cash)}</strong>. No corresponde al saldo disponible en caja.</p>}
        {academic && totals.cohortRows.some(row=>row.academicCarryRemoved!==0) && <p>Se excluyó del cálculo el saldo anterior identificado en el memo. El respaldo original no se modificó.</p>}
        <h3>Cohortes incluidas en el ejercicio</h3>
        <div className="table-wrap"><table className="data-table">
          <thead><tr><th scope="col">Cohorte y respaldo</th><th scope="col">Período</th><th scope="col">{useMemoIncome ? "Ingresos según memo" : "Ingresos del ejercicio"}</th><th scope="col">Costos sin overhead</th><th scope="col">Overhead</th><th scope="col">Egresos totales</th><th scope="col">{academic ? "Resultado del ejercicio" : "Resultado sin arrastre"}</th>{professional && <><th scope="col">Saldo anterior incluido</th><th scope="col">Flujo final según memo</th></>}</tr></thead>
          <tbody>{totals.cohortRows.map(row => <tr key={rowKey(row)}>
            <th scope="row">{cohort(row)} · Memo {row.snapshot.memoReference}</th><td>{row.flow.period}</td>
            {[useMemoIncome ? row.flow.incomeAsPrinted : row.operating?.income,row.costs,row.overhead,row.expenses,row.operating?.net,...(professional ? [row.includedCarry,row.flow.netAsPrinted] : [])].map((v,i)=><td key={i} className="numeric">{money(v)}</td>)}
          </tr>)}</tbody>
          <tfoot><tr><th scope="row" colSpan={2}>Total documentado {selected}</th>
            {[useMemoIncome ? printedIncome : totals.income,totals.costs,totals.overhead,totals.expenses,totals.net,...(professional ? [totals.includedCarry,totals.cash] : [])].map((v,i)=><td key={i} className="numeric"><strong>{money(v)}</strong></td>)}
          </tr></tfoot>
        </table></div>
        {useMemoIncome && <p>Se muestran los ingresos impresos en los memorándums. Al faltar el desglose de arrastre en una o más cohortes, el resultado del ejercicio no se puede determinar con estos respaldos.</p>}
        {!!totals.rounding && <p>El resultado conserva la suma de los flujos impresos por VRAF. Diferencia frente a restar los totales: {money(totals.rounding)}.</p>}
        <h3>Partidas de personal y prorrateo documentado</h3>
        <p>Los montos de esta tabla ya están en los egresos. Se indica qué reparto se comprobó y dónde no se puede conciliar el mismo concepto entre cohortes.</p>
        {totals.cohortRows.some(row=>row.flow.detail) ? <div className="table-wrap"><table className="data-table">
          <thead><tr><th scope="col">Partida</th>{totals.cohortRows.map(row=><th scope="col" key={rowKey(row)}>{cohort(row)}</th>)}<th scope="col">Lectura del reparto</th></tr></thead>
          <tbody>{STAFF.map(([key,label])=>{
            const parts = totals.cohortRows.map(row=>row.flow.detail?.staff[key]);
            const shared = parts.filter(part=>part?.shared).length;
            return <tr key={key}><th scope="row">{label}</th>{totals.cohortRows.map((row,i)=><td key={rowKey(row)}>
              <strong>{money(parts[i]?.amount)}</strong>{parts[i] ? <div>{parts[i]!.note}</div> : null}
            </td>)}<td>{shared === parts.length && shared > 1 ? "Prorrateo documentado entre las cohortes mostradas" : shared > 0 ?
              "Prorrateo documentado en parte; no homologar los montos" : "No se acredita reparto entre estas cohortes"}</td></tr>;
          })}</tbody></table></div> : <p>Los registros conservan sus totales, pero aún no tienen un desglose cotejado de estas partidas.</p>}
      </>}
    {shown?.entries.filter(({ snapshot }) => snapshot.notes).map(({ snapshot }) =>
      <p key={JSON.stringify([snapshot.startYear, snapshot.startSemester, snapshot.academicVersion])}><strong>Memo {snapshot.memoReference}:</strong> {snapshot.notes}</p>)}
    <div className="workspace-actions"><Link href="/presupuestos-historicos">Consultar registro histórico VRAF</Link>
      {approvedProjectionUrl&&<Link href={approvedProjectionUrl}>Consultar proyecciones aprobadas en la plataforma por separado</Link>}</div>
  </section>;
}
