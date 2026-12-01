import { describe, expect, it } from "vitest";
import { parseApprovedFlowText, reconcileAnnualSourceFlows } from "@/lib/import/approved-flow-reconciliation";

describe("Conciliación documental de presupuestos", () => {
  it("reconoce los totales de un memorándum con costos negativos y dos años", () => {
    const rows = parseApprovedFlowText([
      "2026    2027",
      "INGRESOS $ 1.000 $ 2.000",
      "TOTAL COSTOS -$3.000 -$4.000",
      "FLUJO DE CAJA NETO -$2.000 -$2.000",
    ].join("\n"));
    expect(rows).toEqual([
      { year: 2026, income: 1000, costs: 3000, net: -2000 },
      { year: 2027, income: 2000, costs: 4000, net: -2000 },
    ]);
    const comparisons = reconcileAnnualSourceFlows([{ year: 2026, income: 1000, costs: 3500, net: -2500 }], rows);
    expect(comparisons[0].netDifference).toBe(500);
    expect(comparisons[0].balanced).toBe(true);
    expect(comparisons[1].balanced).toBe(false);
  });
  it("admite un único año y advierte cuando los totales no cuadran", () => {
    const rows = parseApprovedFlowText("DETALLE 2026\nINGRESOS $100\nTOTAL COSTOS ($200)\nFLUJO NETO -$99");
    expect(rows).toHaveLength(1);
    expect(reconcileAnnualSourceFlows(rows, rows)[0].balanced).toBe(false);
  });
  it("rechaza un resumen incompleto", () => {
    expect(parseApprovedFlowText("2026 2027\nINGRESOS $1.000 $2.000")).toEqual([]);
  });
});
