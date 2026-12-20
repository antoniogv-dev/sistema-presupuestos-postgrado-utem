"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import { VrafMemoParameters } from "@/components/VrafMemoParameters";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";
import { responseBody } from "@/lib/mappers/budget-api";
import { MAX_MEMO_JSON_BYTES, operatingAmounts, parseMemoSnapshot, type MemoSnapshot, type StoredMemo } from "@/lib/finance/approved-memo-ledger";

const clp = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
const money = (value: number | null | undefined) => value == null ? "No informado" : clp.format(value);

function MemoTable({ snapshot }: { snapshot: MemoSnapshot }) {
  return <div className="table-scroll"><table>
    <caption>Memo VRAF N.º {snapshot.memoReference} · {snapshot.memoDate}</caption>
    <thead><tr>
      <th scope="col">Período</th><th scope="col">Ingresos según memo</th><th scope="col">Egresos según memo</th>
      <th scope="col">Overhead por separado</th><th scope="col">Saldo anterior</th><th scope="col">Flujo según memo</th>
      <th scope="col">Ingresos operativos</th><th scope="col">Flujo operativo</th>
    </tr></thead>
    <tbody>{snapshot.flows.map((flow) => {
      const operating = operatingAmounts(flow);
      return <tr key={flow.period}>
        <th scope="row">{flow.period}</th><td>{money(flow.incomeAsPrinted)}</td><td>{money(flow.expensesAsPrinted)}</td>
        <td>{money(flow.centralOverheadOutsideExpenses + flow.facultyOverheadOutsideExpenses)}</td>
        <td>{money(flow.openingBalance)}{flow.carryBasis === "INCLUIDO" ? " (incluido)" : ""}</td>
        <td>{money(flow.netAsPrinted)}</td><td>{money(operating?.income)}</td><td>{money(operating?.net)}</td>
      </tr>;
    })}</tbody>
  </table></div>;
}

export default function ApprovedMemosPage() {
  const [entries, setEntries] = useState<StoredMemo[]>([]);
  const [canRegister, setCanRegister] = useState(false);
  const [candidate, setCandidate] = useState<MemoSnapshot | null>(null);
  const [filter, setFilter] = useState("");
  const [documentReviewed, setDocumentReviewed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    const response = await fetch("/api/presupuestos-historicos", { cache: "no-store" });
    const data = await responseBody<{ entries: StoredMemo[]; canRegister: boolean }>(response);
    setEntries(data.entries);
    setCanRegister(Boolean(data.canRegister));
  }
  useEffect(() => {
    void refresh().catch((reason: Error) => setError(reason.message)).finally(() => setLoading(false));
  }, []);

  async function prepare(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    setCandidate(null);
    setDocumentReviewed(false);
    setError("");
    setMessage("");
    if (!file) return;
    try {
      if (file.size > MAX_MEMO_JSON_BYTES) throw new Error("El archivo supera el límite permitido para un solo memo.");
      setCandidate(parseMemoSnapshot(JSON.parse(await file.text())));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No fue posible validar el archivo.");
    }
  }

  async function register() {
    if (!candidate || !documentReviewed || saving || !canRegister) return;
    setError("");
    setMessage("");
    setSaving(true);
    try {
      const response = await fetch("/api/presupuestos-historicos", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentReviewed, snapshot: candidate }),
      });
      const data = await responseBody<{ created: boolean; supplemented?: boolean }>(response);
      setCandidate(null);
      setDocumentReviewed(false);
      setMessage(data.created ? "Memorándum registrado. Las proyecciones no se modificaron." : data.supplemented ? "Desglose incorporado sin cambiar los totales del memorándum." : "El registro ya existía con las mismas cifras.");
      try { await refresh(); } catch { setError("Se confirmó el registro, pero no se pudo refrescar el listado."); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "No fue posible completar el registro."); }
    finally { setSaving(false); }
  }
  const query = filter.trim().toLocaleLowerCase("es-CL");
  const filtered = entries.filter(({ snapshot, programName, costCenter }) =>
    [snapshot.programCode, programName, costCenter ?? "", String(snapshot.startYear), snapshot.memoReference].join(" ").toLocaleLowerCase("es-CL").includes(query));
  return <AppShell><div className="page-stack">
    <PageHeader eyebrow="Presupuestos" title="Registro histórico por memo VRAF" description="Montos documentados, separados del presupuesto editable. No se recalculan ni se suman al consolidado de proyecciones." />
    {error ? <p role="alert">{error}</p> : null}
    {message ? <p role="status">{message}</p> : null}
    {canRegister ? <section className="panel">
      <h2>Registrar un memo cotejado</h2>
      <p>Use un archivo JSON de un solo memo. Un desglose nuevo puede completar un registro existente, pero no modificar sus cifras ni sustituir el PDF firmado.</p>
      <label>Archivo del registro <input type="file" accept=".json,application/json" onChange={prepare} disabled={saving}/></label>
      {candidate ? <div>
        <h3>{candidate.programCode} · {candidate.programName} · {candidate.startYear}-{candidate.startSemester}S · Versión {candidate.academicVersion}</h3>
        <p>Respaldo: {candidate.sourceFile}. Matrícula inicial: {candidate.initialStudents ?? "No informada"}.</p>
        <MemoTable snapshot={candidate}/>
        <VrafMemoParameters parameters={candidate.parameters}/>
        <label><input type="checkbox" checked={documentReviewed} disabled={saving}
          onChange={(e) => setDocumentReviewed(e.target.checked)}/> Cotejé las cifras con el memo firmado y confirmé cuál versión está vigente.</label>
        <div><button type="button" className="button primary" disabled={!documentReviewed || saving} onClick={() => void register()}>
          {saving ? "Registrando…" : "Registrar sin recalcular"}
        </button></div>
      </div> : null}
    </section> : null}
    <section className="panel">
      <h2>Memorándums registrados</h2>
      <label>Buscar por programa, centro de costo, cohorte o memo <input value={filter} onChange={(event) => setFilter(event.target.value)}/></label>
      {loading ? <p>Cargando registros históricos…</p> : !error && filtered.length === 0 ? <p>No hay registros históricos para mostrar.</p> : null}
      {filtered.map(({ snapshot, programName, costCenter }) => <details key={`${snapshot.programCode}:${snapshot.startYear}:${snapshot.startSemester}:${snapshot.academicVersion}`}>
        <summary>{snapshot.programCode} · {programName} · {snapshot.startYear}-{snapshot.startSemester}S · Versión {snapshot.academicVersion} · Memo {snapshot.memoReference}</summary>
        <p>Centro de costo del programa: {costCenter ?? "No informado"}. Respaldo: {snapshot.sourceFile}.</p>
        <p>Matrícula inicial: {snapshot.initialStudents ?? "No informada"}. {snapshot.notes}</p>
        <MemoTable snapshot={snapshot}/>
        <VrafMemoParameters parameters={snapshot.parameters}/>
      </details>)}
    </section>
  </div></AppShell>;
}
