import { describe, expect, it } from "vitest";
import { hasExistingImportCohort } from "../lib/import/import-cohort-identity";
describe("identidad de importación de cohortes", () => {
  const target = { programId: "ficticio", startYear: 2024, startSemester: 1 };
  it("rechaza coincidencia aunque cambie la revisión", () => {
    expect(hasExistingImportCohort([{ ...target, status: "BORRADOR", version: "R2" } as typeof target & {status:string}], target)).toBe(true);
  });
  it("no mezcla semestres ni programas", () => {
    expect(hasExistingImportCohort([{ ...target, startSemester: 2, status: "APROBADO" }, { ...target, programId: "otro", status: "APROBADO" }], target)).toBe(false);
  });
  it("excluye eliminados y reemplazados", () => {
    expect(hasExistingImportCohort([{ ...target, status: "REEMPLAZADO" }, { ...target, status: "BORRADOR", deletedAt: "2026-01-01" }], target)).toBe(false);
  });
});
