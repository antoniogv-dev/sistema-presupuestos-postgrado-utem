import { expect, test } from "@playwright/test";
import type { StoredMemo } from "../lib/finance/approved-memo-ledger";

test("abre el consolidado documentado y mantiene la simulación separada", async ({ page }) => {
  const professional = { id: "mgp", code: "MGP", name: "Gerencia Pública", type: "MAGISTER_PROFESIONAL" };
  const undocumented = { id: "other", code: "OTRO", name: "Programa sin respaldo", type: "MAGISTER_ACADEMICO" };
  const doctorate = { id: "docmip", code: "DOCMIP", name: "Doctorado de prueba", type: "DOCTORADO" };
  function memo(startYear: number, academicVersion: string, netAsPrinted: number, openingBalance: number | null): StoredMemo {
    return {
      programName: professional.name, costCenter: null,
      snapshot: {
        programCode: professional.code, programName: professional.name, startYear, startSemester: 1,
        academicVersion, memoReference: academicVersion + "/2026", memoDate: "2026-12-12",
        sourceFile: "memo.pdf", sourceHash: "a".repeat(64), initialStudents: null, notes: "",
        flows: [{ period: "2027", incomeAsPrinted: 1_500_000 + netAsPrinted, expensesAsPrinted: 1_500_000, netAsPrinted,
          openingBalance, carryBasis: openingBalance === null ? "NO_INFORMADO" : "INCLUIDO",
          centralOverheadOutsideExpenses: 0, facultyOverheadOutsideExpenses: 0 }]
      }
    };
  }
  await page.clock.setFixedTime(new Date("2026-12-18T19:00:00Z"));
  await page.route("**/api/me", route => route.fulfill({ json: { name: "Pruebas", roles: ["GESTOR"] } }));
  await page.route("**/api/budgets", route => route.fulfill({ json: [] }));
  await page.route("**/api/parameters", route => route.fulfill({ json: {} }));
  await page.route("**/api/programs?includeInactive=1", route => route.fulfill({ json: [professional, undocumented, doctorate] }));
  await page.route("**/api/presupuestos-historicos?*", route => route.fulfill({ json: {
    entries: new URL(route.request().url()).searchParams.get("program") === "MGP"
      ? [memo(2026, "7", 417_111, 0), memo(2027, "8", -307_588, null)]
      : new URL(route.request().url()).searchParams.get("program") === "DOCMIP"
        ? [memo(2024,"5",-100_000,null),memo(2025,"6",-200_000,null),memo(2026,"7",-300_000,null),memo(2027,"8",-400_000,null)] : []
  } }));

  await page.goto("/consolidado-programa?program=mgp");
  await expect(page.getByRole("heading", { name: "Consolidado anual respaldado por VRAF" })).toBeVisible();
  await expect(page.getByLabel("Ejercicio presupuestario")).toHaveValue("2027");
  await expect(page.getByRole("rowheader", { name: /2026-1S · Versión 7/ })).toBeVisible();
  await expect(page.getByRole("rowheader", { name: /2027-1S · Versión 8/ })).toBeVisible();
  await expect(page.getByText(/Suma de saldos finales impresos/)).toContainText("109.523");
  await expect(page.getByText(/No evaluable sin conocer el arrastre/)).toBeVisible();
  await expect(page.getByLabel("Alcance de la simulación")).toHaveCount(0);
  await page.getByRole("button", { name: "Abrir simulación de prorrateo" }).click();
  await expect(page.getByLabel("Alcance de la simulación")).toHaveValue("APPROVED");
  await page.getByLabel("Alcance de la simulación").selectOption("WORK");
  await expect(page.getByText(/Suma de saldos finales impresos/)).toContainText("109.523");

  await page.getByLabel("Ejercicio presupuestario").selectOption("2026");
  await expect(page.getByText("Sin flujo respaldado en 2026")).toBeVisible();
  await page.getByLabel("Programa", { exact: true }).selectOption("other");
  await expect(page.getByText("Sin flujo respaldado en 2026")).toBeVisible();
  await expect(page.getByRole("rowheader", { name: /Versión 7/ })).toHaveCount(0);
  await page.getByLabel("Programa", { exact: true }).selectOption("docmip");
  await page.getByLabel("Ejercicio presupuestario").selectOption("2027");
  await expect(page.getByText("4 cohortes con respaldo en 2027.")).toBeVisible();
  await expect(page.getByText(/Resultado documentado del ejercicio/)).toContainText("1.000.000");
  await expect(page.getByRole("columnheader", { name: "Saldo anterior incluido" })).toHaveCount(0);
  await expect(page.getByText(/No evaluable sin conocer el arrastre/)).toHaveCount(0);
});
