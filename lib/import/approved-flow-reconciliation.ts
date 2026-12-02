export interface AnnualSourceFlow {
  year: number;
  income: number;
  costs: number;
  net: number;
}

export interface AnnualFlowReconciliation {
  year: number;
  excel?: AnnualSourceFlow;
  approved?: AnnualSourceFlow;
  incomeDifference?: number;
  costDifference?: number;
  netDifference?: number;
  balanced: boolean;
}

/** Preserve source totals. A mismatch is a finding, never a silent correction. */
export function reconcileAnnualSourceFlows(excel: AnnualSourceFlow[], approved: AnnualSourceFlow[]): AnnualFlowReconciliation[] {
  const years = [...new Set([...excel, ...approved].map((row) => row.year))].sort((a, b) => a - b);
  return years.map((year) => {
    const original = excel.find((row) => row.year === year);
    const official = approved.find((row) => row.year === year);
    const balanced = [original, official].every((row) => Boolean(row && Math.abs(row.income - row.costs - row.net) < 0.51));
    return {
      year, excel: original, approved: official, balanced,
      ...(original && official ? {
        incomeDifference: official.income - original.income,
        costDifference: official.costs - original.costs,
        netDifference: official.net - original.net,
      } : {}),
    };
  });
}

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
}

/**
 * Reads the annual summary copied as text from the official memorandum.
 * Only three explicit totals are recognized; missing/ambiguous columns are rejected.
 * Never infers approval, validates a signature, or changes the budget.
 */
export function parseApprovedFlowText(text: string): AnnualSourceFlow[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const candidates: AnnualSourceFlow[][] = [];
  for (let index = 0; index < lines.length; index++) {
    const heading = lines[index];
    if (!/^(?:(?:DETALLE|CONCEPTO[S]?)\s+)?20\d{2}(?:\s+20\d{2})*$/i.test(heading)) continue;
    const years = (heading.match(/20\d{2}/g) ?? []).map(Number);
    if (new Set(years).size !== years.length) continue;
    const values: Partial<Record<"income" | "costs" | "net", number[]>> = {};
    for (const line of lines.slice(index + 1, index + 70)) {
      const label = normalize(line);
      const key = /^(?:INGRESOS(?: TOTAL(?:ES)?)?|TOTAL INGRESOS)\s+/.test(label) ? "income"
        : /^(?:TOTAL COSTOS(?: Y GASTOS)?|TOTAL EGRESOS)\s+/.test(label) ? "costs"
        : /^(?:FLUJO DE CAJA NETO|FLUJO NETO|RESULTADO ECONOMICO)\s+/.test(label) ? "net" : undefined;
      if (!key) continue;
      const matches = line.match(/\(?\s*-?\s*\$\s*-?\s*\d+(?:\.\d{3})*(?:,\d+)?\s*\)?/g) ?? [];
      const amounts = matches.map((amount) => {
        const negative = amount.includes("-") || amount.includes("(");
        const numeric = Number(amount.replace(/[^\d,]/g, "").replace(",", "."));
        return negative ? -numeric : numeric;
      });
      if (amounts.length !== years.length || amounts.some((amount) => !Number.isFinite(amount))) continue;
      if (values[key]) break;
      values[key] = amounts;
      if (values.income && values.costs && values.net) {
        candidates.push(years.map((year, column) => ({ year, income: values.income![column], costs: Math.abs(values.costs![column]), net: values.net![column] })));
        break;
      }
    }
  }
  return candidates.length === 1 ? candidates[0] : [];
}
