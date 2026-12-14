"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatCLP } from "@/lib/calculations/currency";
import { operatingAmounts, type StoredMemo } from "@/lib/finance/approved-memo-ledger";

type Result = { programCode: string; entries: StoredMemo[]; error?: string };
const money = (value: number | null | undefined) => value == null ? "No informado" : formatCLP(value);

export function ProgramMemoReference({ programCode }: { programCode: string }) {
  const [result, setResult] = useState<Result>();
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
        if (!controller.signal.aborted) setResult({ programCode, entries: [], error: "No fue posible consultar los memorándums. La simulación mantiene sus datos propios." });
      }
    })();
    return () => controller.abort();
  }, [programCode]);

  if (!programCode) return null;
  const shown = result?.programCode === programCode ? result : null;
  const rows = (shown?.entries ?? []).flatMap(({ snapshot }) =>
    snapshot.flows.map(flow => ({ snapshot, flow, operating: operatingAmounts(flow) })))
    .sort((a, b) => a.flow.period.localeCompare(b.flow.period) ||
      a.snapshot.startYear - b.snapshot.startYear || a.snapshot.startSemester - b.snapshot.startSemester ||
      a.snapshot.academicVersion.localeCompare(b.snapshot.academicVersion, "es", { numeric: true }));
  return <section className="panel" aria-labelledby="memo-reference-title">
    <h2 id="memo-reference-title">Presupuestos respaldados por VRAF</h2>
    <p>Consulta por ejercicio y cohorte de ingreso. Estas cifras son las de los memorándums y no se suman ni se vuelven a prorratear en la simulación de abajo. El saldo anterior se muestra por separado del flujo operativo.</p>
    {!shown ? <p role="status">Cargando memorándums…</p> : shown.error ? <p role="alert">{shown.error}</p> : rows.length === 0 ?
      <p>No hay memorándums registrados para este programa.</p> :
      <div className="table-wrap"><table className="data-table">
        <thead><tr><th scope="col">Ejercicio</th><th scope="col">Cohorte de ingreso</th><th scope="col">Respaldo</th><th scope="col">Ingresos según memo</th><th scope="col">Egresos totales</th><th scope="col">Saldo anterior</th><th scope="col">Flujo según memo</th><th scope="col">Flujo sin saldo anterior</th></tr></thead>
        <tbody>{rows.map(({ snapshot, flow, operating }) => <tr key={JSON.stringify([snapshot.startYear, snapshot.startSemester, snapshot.academicVersion, flow.period])}>
          <th scope="row">{flow.period}</th><td>{snapshot.startYear}-{snapshot.startSemester}S · Versión {snapshot.academicVersion}</td>
          <td>Memo {snapshot.memoReference}</td><td>{money(flow.incomeAsPrinted)}</td>
          <td>{money(flow.expensesAsPrinted + flow.centralOverheadOutsideExpenses + flow.facultyOverheadOutsideExpenses)}</td>
          <td>{money(flow.openingBalance)}</td><td>{money(flow.netAsPrinted)}</td><td>{money(operating?.net)}</td>
        </tr>)}</tbody>
      </table></div>}
    {shown?.entries.filter(({ snapshot }) => snapshot.notes).map(({ snapshot }) =>
      <p key={JSON.stringify([snapshot.startYear, snapshot.startSemester, snapshot.academicVersion])}><strong>Memo {snapshot.memoReference}:</strong> {snapshot.notes}</p>)}
    <Link href="/presupuestos-historicos">Consultar registro histórico VRAF</Link>
  </section>;
}
