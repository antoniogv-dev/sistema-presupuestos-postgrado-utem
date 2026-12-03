import { describe, expect, it } from "vitest";
import { applyApprovedParameters } from "@/lib/import/approved-parameter-overrides";
import type { BudgetAnnualOverride, SemesterParameters } from "@/lib/calculations/types";

const baseAnnual = { year: 2027, annualTuition: 2900000, annualEnrollmentFee: 190000, directionAllocationRate: 0.5, directionProrated: true } as BudgetAnnualOverride;
const baseSemester = { year: 2027, semester: 1, activeStudents: 5, maintenanceScholarshipStudents: 5, maintenanceScholarshipMonths: 6 } as SemesterParameters;

describe("Prevalencia de parámetros del memorándum", () => {
  it("reemplaza valores del Excel, admite cero explícito, conserva campos vacíos y registra cambios", () => {
    const result = applyApprovedParameters([baseAnnual], [baseSemester], {
      "2027:annualEnrollmentFee": "0",
      "2027:annualTuition": "",
      "2027:directionAllocationRate": "100",
    }, { "2027-1S:maintenanceScholarshipMonths": "5" });
    expect(result.annualOverrides[0].annualEnrollmentFee).toBe(0);
    expect(result.annualOverrides[0].annualTuition).toBe(2900000);
    expect(result.annualOverrides[0].directionAllocationRate).toBe(1);
    expect(result.annualOverrides[0].directionProrated).toBe(false);
    expect(result.semesters[0].maintenanceScholarshipMonths).toBe(5);
    expect(result.changes).toHaveLength(3);
    expect(baseAnnual.annualEnrollmentFee).toBe(190000);
  });
  it("rechaza valores inválidos o períodos sin respaldo", () => {
    expect(() => applyApprovedParameters([baseAnnual], [baseSemester], { "2027:directionAllocationRate": "101" }, {})).toThrow();
    expect(() => applyApprovedParameters([baseAnnual], [baseSemester], { "2028:annualEnrollmentFee": "1" }, {})).toThrow();
    expect(() => applyApprovedParameters([baseAnnual], [baseSemester], {}, { "2027-1S:maintenanceScholarshipStudents": "6" })).toThrow();
  });
});
