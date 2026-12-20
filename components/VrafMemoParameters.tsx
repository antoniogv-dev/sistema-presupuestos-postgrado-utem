import { formatCLP } from "@/lib/calculations/currency";
import { MEMO_PARAMETERS, memoParameterUnit, type MemoParameter } from "@/lib/finance/approved-memo-ledger";

const percent = new Intl.NumberFormat("es-CL", { style: "percent", maximumFractionDigits: 2 });
export function VrafMemoParameters({ parameters }: { parameters?: MemoParameter[] }) {
  if (!parameters?.length) return <p>Aún no hay parámetros transcritos de este memo. Los valores de la simulación no sustituyen los del documento.</p>;
  return <div className="table-wrap"><table className="data-table">
    <caption>Parámetros documentados del presupuesto</caption>
    <thead><tr><th>Parámetro</th><th>Ejercicio</th><th>Valor</th><th>Respaldo en el memo</th></tr></thead>
    <tbody>{parameters.map(p => {
      const unit = memoParameterUnit(p.code);
      return <tr key={`${p.code}:${p.year}`}><th>{MEMO_PARAMETERS[p.code]}</th>
        <td>{p.year ?? "General"}</td>
        <td>{unit === "CLP" ? formatCLP(p.amount) : unit === "PERCENT_BP" ? percent.format(p.amount / 10_000) : p.amount}</td>
        <td>{p.evidence}</td></tr>;
    })}</tbody>
  </table></div>;
}
