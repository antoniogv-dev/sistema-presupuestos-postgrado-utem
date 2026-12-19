import type { CohortBudget } from "../calculations/types";
import type { adaptiveCashflowValues } from "./cashflow-view";

export type FlowField = Parameters<typeof adaptiveCashflowValues>[1];

export type FlowRow = {
  label: string;
  field: FlowField;
  sign?: -1 | 1;
  total?: boolean;
  informational?: boolean;
  show?: (budget: CohortBudget) => boolean;
};

export const incomeRows: FlowRow[] = [
  { label: "Matrícula bruta (informativa)", field: "grossEnrollmentFee", informational: true },
  { label: "Descuentos matrícula (informativos)", field: "enrollmentDiscounts", sign: -1, informational: true },
  { label: "Matrícula reconocida (ingreso del programa)", field: "recognizedEnrollmentFee" },
  { label: "Arancel neto esperado", field: "netTuitionIncome", total: true },
  { label: "Arancel bruto (componente)", field: "grossTuition" },
  { label: "Descuentos arancel", field: "discounts", sign: -1 },
  { label: "Beca interna de arancel", field: "internalTuitionScholarships", sign: -1, show: (budget) => budget.scholarshipsEnabled },
  { label: "Incobrabilidad", field: "badDebt", sign: -1 },
  { label: "Ingresos externos", field: "externalIncome" },
  { label: "Financiamiento institucional", field: "institutionalFinancing" },
  { label: "Otros ingresos", field: "otherIncome" },
  { label: "INGRESOS TOTAL", field: "totalIncome", total: true },
];

export const costRows: FlowRow[] = [
  { label: "Docencia total", field: "directTeachingCost", sign: -1 },
  { label: "Ahorro por asignaturas compartidas (ya aplicado)", field: "sharedCourseSavings", informational: true },
  { label: "Horas docentes de reemplazo", field: "replacementTeachingCost", sign: -1 },
  { label: "Guía de tesis", field: "thesisGuidanceCost", sign: -1 },
  { label: "HONORARIOS ACADÉMICOS", field: "academicHonoraria", sign: -1, total: true },
  { label: "Dirección", field: "direction", sign: -1 },
  { label: "Asistencia de dirección", field: "assistance", sign: -1 },
  { label: "Otros honorarios no académicos", field: "otherNonAcademicHonoraria", sign: -1 },
  { label: "HONORARIOS NO ACADÉMICOS", field: "nonAcademicHonoraria", sign: -1, total: true },
  { label: "Gastos operacionales / bienes y servicios", field: "operational", sign: -1 },
  { label: "Software y licencias", field: "software", sign: -1 },
  { label: "Difusión", field: "diffusion", sign: -1 },
  { label: "Congresos y pasantías", field: "congressesInternships", sign: -1 },
  { label: "Libros y publicaciones", field: "booksPublications", sign: -1 },
  { label: "Pasajes y fletes", field: "travelFreight", sign: -1 },
  { label: "Viáticos", field: "perDiem", sign: -1 },
  { label: "Alimentos y bebidas", field: "foodBeverages", sign: -1 },
  { label: "Otros costos y gastos", field: "otherCosts", sign: -1 },
  { label: "Equipamiento", field: "equipment", sign: -1 },
  { label: "Becas de manutención (incluidas en becas y ayudas)", field: "maintenanceScholarships", sign: -1, informational: true },
  { label: "BECAS Y AYUDAS", field: "scholarshipsAndAid", sign: -1, total: true },
  { label: "OTROS GASTOS", field: "otherExpenses", sign: -1, total: true },
  { label: "Base de overhead (informativa)", field: "overheadBase", informational: true },
  { label: "Overhead central", field: "centralOverhead", sign: -1 },
  { label: "Overhead facultad", field: "facultyOverhead", sign: -1 },
  { label: "TOTAL COSTOS Y GASTOS", field: "totalExpenses", sign: -1, total: true },
  { label: "FLUJO NETO", field: "netFlow", total: true },
  { label: "Arrastre inicial", field: "startingCarryover" },
  { label: "SALDO FINAL ACUMULADO", field: "accumulatedFlow", total: true },
];

