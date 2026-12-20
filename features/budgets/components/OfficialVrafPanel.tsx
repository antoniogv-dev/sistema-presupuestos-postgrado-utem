"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { VrafMemoParameters } from "@/components/VrafMemoParameters";
import { formatCLP } from "@/lib/calculations/currency";
import { responseBody } from "@/lib/mappers/budget-api";
import type { MemoSnapshot } from "@/lib/finance/approved-memo-ledger";

type Candidate = { memo: MemoSnapshot; expectedRevision: number } | { memo: null };
export function OfficialVrafPanel({ budgetId, approved, canApply, onApplied }: {
  budgetId: string; approved?: MemoSnapshot; canApply: boolean; onApplied: () => Promise<void>;
}) {
  const [candidate, setCandidate] = useState<Candidate>({ memo: null });
  const [reviewed, setReviewed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/budgets/${encodeURIComponent(budgetId)}/apply-vraf`;

  useEffect(() => {
    if (approved || !canApply) return;
    const c = new AbortController();
    void fetch(url, { signal: c.signal, cache: "no-store" })
      .then(responseBody<Candidate>).then(setCandidate)
      .catch(reason => { if (!c.signal.aborted) setError(reason instanceof Error ? reason.message : "No se pudo consultar el memo."); });
    return () => c.abort();
  }, [url, approved, canApply]);

  const memo = approved ?? candidate.memo;
  if (!memo) return error ? <div className="notice warning" role="alert">{error}</div> : null;
  async function apply() {
    if (!candidate.memo || !reviewed || !canApply || saving) return;
    setSaving(true);
    setError("");
    try {
      await responseBody(await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision: candidate.expectedRevision, memoReference: candidate.memo.memoReference, sourceHash: candidate.memo.sourceHash, reviewed: true }),
      }));
      await onApplied();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo aplicar el memo.");
    } finally { setSaving(false); }
  }

  return <section className="panel">
    <h2>{approved ? "Presupuesto oficial aprobado" : "Memorándum VRAF disponible para aplicar"}</h2>
    <p>Memo VRAF N.º {memo.memoReference} · {memo.memoDate} · {memo.programCode} {memo.startYear}-{memo.startSemester}S · Versión {memo.academicVersion}.</p>
    <p>{approved ? "Estos son los valores oficiales de esta ficha. La formulación anterior queda en el historial." : "Al aplicar se sustituye la proyección por estos valores, se aprueba la ficha y se conserva la revisión anterior."}</p>
    <p>{memo.notes}</p>
    {error && <div className="notice warning" role="alert">{error}</div>}
    <div className="table-wrap"><table className="data-table">
      <caption>Flujo anual según memo firmado</caption>
      <thead><tr><th>Período</th><th>Ingresos</th><th>Total gastos</th><th>Saldo anterior</th><th>Flujo neto</th></tr></thead>
      <tbody>{memo.flows.map(f => <tr key={f.period}><th>{f.period}</th>
        <td>{formatCLP(f.incomeAsPrinted)}</td>
        <td>{formatCLP(f.expensesAsPrinted + f.centralOverheadOutsideExpenses + f.facultyOverheadOutsideExpenses)}</td>
        <td>{f.openingBalance === null ? "No informado" : formatCLP(f.openingBalance)}{f.carryBasis === "INCLUIDO" ? " (incluido)" : ""}</td>
        <td>{formatCLP(f.netAsPrinted)}</td></tr>)}</tbody>
    </table></div>
    <h3>Parámetros del memo</h3>
    <VrafMemoParameters parameters={memo.parameters} />
    {!approved && <div className="workspace-actions">
      <label><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} disabled={saving}/>
        Cotejé el memo firmado, la cohorte y la versión vigente.
      </label>
      <button type="button" className="button primary" disabled={!reviewed || saving || !canApply} onClick={() => void apply()}>{saving ? "Aplicando…" : "Aplicar memo como presupuesto oficial"}</button>
    </div>}
    <Link href="/versiones">Ver historial de revisiones</Link>
  </section>;
}
