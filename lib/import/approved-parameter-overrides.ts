import type { BudgetAnnualOverride, SemesterParameters } from "../calculations/types";

export const approvedAnnualFields = [
  { key: "annualTuition", label: "Arancel anual", kind: "money" },
  { key: "annualEnrollmentFee", label: "Matrícula anual", kind: "money" },
  { key: "directTeachingHourValue", label: "Valor hora docencia directa", kind: "money" },
  { key: "maintenanceScholarshipMonthlyValue", label: "Beca manutención mensual", kind: "money" },
  { key: "annualDirection", label: "Dirección anual base", kind: "money" },
  { key: "directionAllocationRate", label: "Imputación Dirección (%)", kind: "rate" },
  { key: "annualAssistance", label: "Asistencia anual base", kind: "money" },
  { key: "assistanceAllocationRate", label: "Imputación Asistencia (%)", kind: "rate" },
] as const;

export const approvedSemesterFields = [
  { key: "activeStudents", label: "Estudiantes activos" },
  { key: "maintenanceScholarshipStudents", label: "Becarios de manutención" },
  { key: "maintenanceScholarshipMonths", label: "Cuotas de manutención del semestre" },
] as const;

export type ApprovedAnnualField = typeof approvedAnnualFields[number]["key"];
export type ApprovedSemesterField = typeof approvedSemesterFields[number]["key"];
export type AnnualMemoInput = Record<string, string>;
export type SemesterMemoInput = Record<string, string>;
export interface MemoParameterChange { period: string; field: string; original: number; approved: number; }

function numberFromInput(raw: string, label: string, rate = false): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || (!rate && !Number.isInteger(value)) || (rate && value > 100)) {
    throw new Error("Valor aprobado inválido: " + label);
  }
  return rate ? value / 100 : value;
}

/** The memo wins over the Excel and model defaults. Empty means not specified;
 * zero is an explicit value, not a fallback. Apply before financial calculation. */
export function applyApprovedParameters(
  annual: BudgetAnnualOverride[],
  semesters: SemesterParameters[],
  annualInput: AnnualMemoInput,
  semesterInput: SemesterMemoInput,
) {
  const changes: MemoParameterChange[] = [];
  const annualKeys = new Set(annual.flatMap((row) => approvedAnnualFields.map((field) => row.year + ":" + field.key)));
  const semesterKeys = new Set(semesters.flatMap((row) => approvedSemesterFields.map((field) => row.year + "-" + row.semester + "S:" + field.key)));
  for (const [key, raw] of Object.entries(annualInput)) if (raw.trim() && !annualKeys.has(key)) throw new Error("Parámetro aprobado fuera del horizonte o sin anualidad base: " + key);
  for (const [key, raw] of Object.entries(semesterInput)) if (raw.trim() && !semesterKeys.has(key)) throw new Error("Parámetro aprobado fuera del horizonte: " + key);
  const annualOverrides = annual.map((row) => {
    const next = { ...row };
    for (const field of approvedAnnualFields) {
      const raw = annualInput[row.year + ":" + field.key]?.trim();
      if (!raw) continue;
      const value = numberFromInput(raw, field.label, field.kind === "rate");
      if (row[field.key] !== value) changes.push({ period: String(row.year), field: field.key, original: row[field.key], approved: value });
      next[field.key] = value;
      if (field.key === "directionAllocationRate") next.directionProrated = value < 1;
      if (field.key === "assistanceAllocationRate") next.assistanceProrated = value < 1;
    }
    return next;
  });
  const semesterOverrides = semesters.map((row) => {
    const next = { ...row };
    const period = row.year + "-" + row.semester + "S";
    for (const field of approvedSemesterFields) {
      const raw = semesterInput[period + ":" + field.key]?.trim();
      if (!raw) continue;
      const value = numberFromInput(raw, field.label);
      if (field.key === "maintenanceScholarshipMonths" && value > 6) throw new Error("Las cuotas de manutención por semestre no pueden exceder seis.");
      if (row[field.key] !== value) changes.push({ period, field: field.key, original: row[field.key], approved: value });
      next[field.key] = value;
    }
    if (next.maintenanceScholarshipStudents > next.activeStudents) throw new Error("Becarios de manutención superan estudiantes activos en " + period);
    return next;
  });
  return { annualOverrides, semesters: semesterOverrides, changes };
}
