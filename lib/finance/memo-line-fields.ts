import { incomeRows, costRows, type FlowField } from "./cashflow-rows";

// Only detail (never the signed totals). These distinctions are preserved when
// a memo makes them explicit and cannot be inferred from the editable engine.
export const extraIncomeRows = [
  { field: "anidTuition", label: "Ingresos por arancel ANID" },
] as const;
export const extraCostRows = [
  { field: "academicCommitment", label: "Docentes: compromiso académico (no equivale a honorarios)" },
  { field: "externalTeachingHonoraria", label: "Docentes externos a honorarios" },
  { field: "teachingNotSplit", label: "Docentes: sin desglose entre compromiso y honorarios" },
  { field: "researchAssistantships", label: "Ayudantías de investigación" },
  { field: "teachingMaterials", label: "Materiales de enseñanza" },
  { field: "researchTravelLodging", label: "Movilidad académica / hospedaje" },
  { field: "pettyCash", label: "Giro para rendir" },
  { field: "seminarsService", label: "Seminarios nacionales o internacionales" },
  { field: "classCoffee", label: "Coffee break de clases" },
  { field: "eventCoffee", label: "Coffee break de eventos" },
  { field: "guestSpeakers", label: "Charlistas" },
] as const;
type MemoExtraField = (typeof extraIncomeRows)[number]["field"] | (typeof extraCostRows)[number]["field"];
export type MemoLineField = FlowField | MemoExtraField;
const computedFields = new Set(["totalIncome","totalExpenses","netFlow","startingCarryover","accumulatedFlow","centralOverhead","facultyOverhead","direction","assistance"]);
export const memoDetailFields = new Set<string>([...incomeRows,...costRows,...extraIncomeRows,...extraCostRows].map(row=>row.field).filter(field=>!computedFields.has(field)));
