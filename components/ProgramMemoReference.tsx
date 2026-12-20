"use client";

import Link from "next/link";
import { DocumentedStaffAdjustment } from "./DocumentedStaffAdjustment";
import type { ProgramType } from "@/lib/calculations/types";
import { useEffect, useState } from "react";
import { formatCLP } from "@/lib/calculations/currency";
import { STAFF, type StoredMemo } from "@/lib/finance/approved-memo-ledger";
import { documentedProgramRows } from "@/lib/finance/documented-program-balance";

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
  const cohortRows = rows.filter(row => row.year === selected);
  const printed = [
    ["Ingresos según memo", "income", "incomeAsPrinted"],
    ["Egresos según memo", "cost", "expensesAsPrinted"],
    ["Flujo final según memo", "result", "netAsPrinted"],
  ] as const;
  return <section className="panel" aria-labelledby="memo-reference-title">
    <h2 id="memo-reference-title">Consolidado anual respaldado por VRAF</h2>
    <p>Se muestran los ingresos, egresos y el flujo final tal como están registrados en cada memorándum. La última columna solo suma las cifras de las cohortes mostradas.</p>
    {!shown ? <p role="status">Cargando memorándums…</p> : shown.error ? <p role="alert">{shown.error}</p> : !cohortRows.length ?
      <p>No hay memorándums registrados para este programa.</p> :
      <>
        <label>Ejercicio de los memorándums <select value={selected} onChange={e=>setYear(Number(e.target.value))}>
          {years.map(y=><option key={y} value={y}>{y}</option>)}
        </select></label>
        <h3>Flujo anual según los memorándums</h3>
        <div className="table-wrap"><table className="data-table">
          <thead><tr><th scope="col">Partida</th>{cohortRows.map(row=><th key={rowKey(row)} scope="col">{cohort(row)}<br/>Memo {row.snapshot.memoReference}</th>)}<th scope="col">Suma de memos {selected}</th></tr></thead>
          <tbody>{printed.map(([label,group,field])=><tr key={field} data-memo-flow={group}>
            <th scope="row">{label}</th>
            {cohortRows.map(row=><td className="numeric" key={rowKey(row)}>{money(row.flow[field])}</td>)}
            <td className="numeric"><strong>{money(cohortRows.reduce((total,row)=>total+row.flow[field],0))}</strong></td>
          </tr>)}</tbody>
        </table></div>
        <h3>Partidas de personal y prorrateo documentado</h3>
        <p>Desglose respaldado por los memorándums. Estas partidas no se vuelven a sumar al flujo anterior.</p>
        {cohortRows.some(row=>row.flow.detail) ? <div className="table-wrap"><table className="data-table">
          <thead><tr><th scope="col">Partida</th>{cohortRows.map(row=><th scope="col" key={rowKey(row)}>{cohort(row)}</th>)}<th scope="col">Lectura del reparto</th></tr></thead>
          <tbody>{STAFF.map(([key,label])=>{
            const parts = cohortRows.map(row=>row.flow.detail?.staff[key]);
            const shared = parts.filter(part=>part?.shared).length;
            return <tr key={key}><th scope="row">{label}</th>{cohortRows.map((row,i)=><td key={rowKey(row)}>
              <strong>{money(parts[i]?.amount)}</strong>{parts[i] ? <div>{parts[i]!.note}</div> : null}
            </td>)}<td>{shared === parts.length && shared > 1 ? "Prorrateo documentado entre las cohortes mostradas" : shared > 0 ?
              "Prorrateo documentado en parte; no homologar los montos" : "No se acredita reparto entre estas cohortes"}</td></tr>;
          })}</tbody></table></div> : <p>Los registros conservan sus totales, pero aún no tienen un desglose cotejado de estas partidas.</p>}
        <DocumentedStaffAdjustment key={programCode+":"+selected} rows={cohortRows} year={selected!} programCode={programCode} programType={programType}/>
      </>}
    {shown?.entries.filter(({ snapshot }) => snapshot.notes).map(({ snapshot }) =>
      <p key={JSON.stringify([snapshot.startYear, snapshot.startSemester, snapshot.academicVersion])}><strong>Memo {snapshot.memoReference}:</strong> {snapshot.notes}</p>)}
    <Link href="/presupuestos-historicos">Consultar registro histórico VRAF</Link>
  </section>;
}
