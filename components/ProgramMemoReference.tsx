"use client";

import Link from "next/link";
import { DocumentedStaffAdjustment } from "./DocumentedStaffAdjustment";
import type { ProgramType } from "@/lib/calculations/types";
import { useEffect, useState } from "react";
import { formatCLP } from "@/lib/calculations/currency";
import { STAFF, type StoredMemo } from "@/lib/finance/approved-memo-ledger";
import { documentedProgramRows, documentedYear } from "@/lib/finance/documented-program-balance";

type Result = { programCode: string; entries: StoredMemo[]; error?: string };
const money = (value: number | null | undefined) => value == null ? "Sin desglose" : formatCLP(value);
const cohort = ({snapshot}: ReturnType<typeof documentedProgramRows>[number]) =>
  `${snapshot.startYear}-${snapshot.startSemester}S · Versión ${snapshot.academicVersion}`;
const rowKey = ({snapshot,flow}: ReturnType<typeof documentedProgramRows>[number]) =>
  JSON.stringify([snapshot.startYear,snapshot.startSemester,snapshot.academicVersion,flow.period]);

export function ProgramMemoReference({ programCode, programType }: { programCode: string; programType?: ProgramType }) {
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
        if (!controller.signal.aborted) setResult({ programCode, entries: [], error: "No fue posible cargar el consolidado respaldado por VRAF. La simulación mantiene sus datos propios." });
      }
    })();
    return () => controller.abort();
  }, [programCode]);

  if (!programCode) return null;
  const shown = result?.programCode === programCode ? result : null;
  const rows = documentedProgramRows(shown?.entries ?? []);
  const years = [...new Set(rows.map(row => row.year))];
  const current = new Date().getFullYear();
  const selected = year && years.includes(year) ? year : years.find(y=>y>=current+1) ?? years.at(-1);
  const totals = selected ? documentedYear(rows,selected) : null;
  const useMemoIncome = totals !== null && totals.income === null;
  const printedIncome = totals?.cohortRows.reduce((sum, row) => sum + row.flow.incomeAsPrinted, 0);
  return <section className="panel" aria-labelledby="memo-reference-title">
    <h2 id="memo-reference-title">Consolidado anual respaldado por VRAF</h2>
    <p>Suma de los presupuestos documentados para el ejercicio. No incluye borradores, no equivale a ejecución real y no vuelve a distribuir los gastos que ya figuran en cada memo.</p>
    {!shown ? <p role="status">Cargando memorándums…</p> : shown.error ? <p role="alert">{shown.error}</p> : !totals ?
      <p>No hay memorándums registrados para este programa.</p> :
      <>
        <label>Ejercicio de los memorándums <select value={selected} onChange={e=>setYear(Number(e.target.value))}>
          {years.map(y=><option key={y} value={y}>{y}</option>)}
        </select></label>
        <p><strong>Resultado del ejercicio sin arrastre: {money(totals.net)}</strong>
          {totals.net !== null ? (totals.net < 0 ? " · Déficit" : totals.net > 0 ? " · Superávit" : " · Equilibrio") : " · No evaluable sin conocer el arrastre"}.
          Flujo final según los memos: <strong>{money(totals.cash)}</strong>.</p>
        <h3>Flujo anual de las cohortes</h3>
        <div className="table-wrap"><table className="data-table">
          <thead><tr><th scope="col">Partida</th>{totals.cohortRows.map(row=><th key={rowKey(row)} scope="col">{cohort(row)}<br/>Memo {row.snapshot.memoReference}</th>)}<th scope="col">Total {selected}</th></tr></thead>
          <tbody>{[
            [useMemoIncome ? "Ingresos según memo" : "Ingresos del ejercicio",useMemoIncome ? printedIncome : totals.income,(row:typeof rows[number])=>useMemoIncome?row.flow.incomeAsPrinted:row.operating?.income,"income"],
            ["Costos sin overhead",totals.costs,(row:typeof rows[number])=>row.costs,"cost"],
            ["Overhead",totals.overhead,(row:typeof rows[number])=>row.overhead,"cost"],
            ["Egresos totales",totals.expenses,(row:typeof rows[number])=>row.expenses,"cost"],
            ["Resultado sin arrastre",totals.net,(row:typeof rows[number])=>row.operating?.net,"result"],
            ["Saldo anterior incluido",totals.includedCarry,(row:typeof rows[number])=>row.includedCarry,""],
            ["Flujo final según memo",totals.cash,(row:typeof rows[number])=>row.flow.netAsPrinted,"result"],
          ].map(([label,total,get,group])=><tr key={String(label)} data-memo-flow={String(group)}>
            <th scope="row">{String(label)}</th>
            {totals.cohortRows.map(row=><td className="numeric" key={rowKey(row)}>{money(typeof get==="function"?get(row):null)}</td>)}
            <td className="numeric"><strong>{money(typeof total==="number"?total:null)}</strong></td>
          </tr>)}</tbody>
        </table></div>
        {useMemoIncome && <p>Se muestran los ingresos impresos en los memorándums. No se calcula el resultado sin arrastre si ese dato no está documentado.</p>}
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
        <DocumentedStaffAdjustment key={programCode+":"+selected} rows={totals.cohortRows} year={selected!} programCode={programCode} programType={programType}/>
      </>}
    {shown?.entries.filter(({ snapshot }) => snapshot.notes).map(({ snapshot }) =>
      <p key={JSON.stringify([snapshot.startYear, snapshot.startSemester, snapshot.academicVersion])}><strong>Memo {snapshot.memoReference}:</strong> {snapshot.notes}</p>)}
    <Link href="/presupuestos-historicos">Consultar registro histórico VRAF</Link>
  </section>;
}
