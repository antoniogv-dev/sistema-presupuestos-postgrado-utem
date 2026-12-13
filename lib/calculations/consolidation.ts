import { calculateBudget } from "./budget-engine";
import { selectCohorts } from "./explicit-proration";
import { manualItemAmountForYear } from "../finance/cost-engine";
import type { BudgetItem, BudgetStatus, CohortBudget, DuplicateCostAlert, InstitutionalParameters, ProgramType } from "./types";

export type ConsolidationScope = "ACTIVE" | "APPROVED";
export interface ConsolidatedYear { year: number; grossIncome: number; grossExpenses: number; normalizedExpenses: number; duplicateAvoided: number; netFlow: number; }
export interface ConsolidationGroup {
  id: string;
  label: string;
  kind: "PROGRAM" | "ACADEMIC" | "PROFESSIONAL" | "INSTITUTIONAL";
  programTypes: ProgramType[];
  scope: ConsolidationScope;
  budgetCount: number;
  rows: ConsolidatedYear[];
}

export const ACTIVE_CONSOLIDATION_STATUSES: BudgetStatus[] = ["En revisión", "Observado", "Aprobado"];
export const APPROVED_CONSOLIDATION_STATUSES: BudgetStatus[] = ["Aprobado"];

export const SHARED_CATEGORIES: BudgetItem["category"][] = [
  "Dirección", "Asistencia de dirección", "Otros honorarios no académicos",
  "Gastos operacionales / Bienes y servicios", "Software y licencias", "Equipamiento",
];
const normalizedName = (value: string) => value.trim().toLocaleLowerCase("es-CL").replace(/\s+/g, " ");
const sum = (values: number[]) => values.reduce((acc, value) => acc + value, 0);

export function isBudgetEligibleForConsolidation(budget: CohortBudget, scope: ConsolidationScope): boolean {
  if (budget.deletedAt) return false;
  const statuses = scope === "APPROVED" ? APPROVED_CONSOLIDATION_STATUSES : ACTIVE_CONSOLIDATION_STATUSES;
  return statuses.includes(budget.status);
}

export function budgetsForConsolidationGroup(budgets: CohortBudget[], group: Pick<ConsolidationGroup, "kind" | "id" | "programTypes" | "scope">): CohortBudget[] {
  return selectCohorts(budgets.map(b=>({...b,programId:b.program.id})),group.scope).selected.filter((budget) => {
    if (!isBudgetEligibleForConsolidation(budget, group.scope)) return false;
    if (group.kind === "PROGRAM") return (group.scope === "APPROVED" ? `program-approved-${budget.program.id}` : `program-${budget.program.id}`) === group.id;
    return group.programTypes.includes(budget.program.type);
  });
}

export function detectPotentialDuplicateCosts(budgets: CohortBudget[], selectedBudgetId?: string): DuplicateCostAlert[] {
  const groups = new Map<string, Array<{ budget: CohortBudget; item: BudgetItem }>>();
  for (const budget of selectCohorts(budgets.map(b=>({...b,programId:b.program.id})),"WORK").selected.filter(candidate=>candidate.alertPotentialDuplicates)) {
    for (const item of budget.manualItems) {
      const key = `${budget.program.id}|${item.year}|${item.category}|${normalizedName(item.name)}`;
      const current = groups.get(key) ?? [];
      current.push({ budget, item });
      groups.set(key, current);
    }
  }
  return [...groups.entries()]
    .filter(([, entries]) => new Set(entries.map(({ budget }) => budget.id)).size > 1)
    .filter(([, entries]) => !selectedBudgetId || entries.some(({ budget }) => budget.id === selectedBudgetId))
    .map(([key, entries]) => ({
      key,
      programId: entries[0].budget.program.id,
      year: entries[0].item.year,
      category: entries[0].item.category,
      name: entries[0].item.name,
      budgetIds: [...new Set(entries.map(({ budget }) => budget.id))],
      cohorts: [...new Set(entries.map(({ budget }) => budget.cohortName))],
      totalAmount: sum(entries.map(({ item }) => item.amount)),
      allMarkedShared: entries.every(({ item }) => item.costType === "Compartido con otras cohortes"),
      message: `${entries[0].item.name} aparece en ${new Set(entries.map(({ budget }) => budget.id)).size} cohortes del mismo programa para ${entries[0].item.year}.`,
    }));
}

export function consolidateBudgets(budgets: CohortBudget[], parameters: InstitutionalParameters): ConsolidatedYear[] {
  const activeBudgets = selectCohorts(budgets.map(b=>({...b,programId:b.program.id})),"WORK").selected;
  const calculated = activeBudgets.map((budget) => ({ budget, result: calculateBudget(budget, parameters) }));
  const years = [...new Set(calculated.flatMap(({ result }) => result.years))].sort((a, b) => a - b);

  return years.map((year) => {
    const entries = calculated.flatMap(({ budget, result }) => {
      const flow = result.annualFlows.find((candidate) => candidate.year === year);
      return flow ? [{ budget, flow }] : [];
    });
    const grossIncome = sum(entries.map(({ flow }) => flow.totalIncome));
    const grossExpenses = sum(entries.map(({ flow }) => flow.totalExpenses));

    // La normalización automática debe operar sólo sobre los costos base del staff/operación.
    // Los costos manuales se normalizan por separado únicamente cuando están marcados como compartidos.
    // De esta forma un gasto manual no se descuenta dos veces del consolidado.
    const automaticCategories: BudgetItem["category"][] = [
      "Dirección", "Asistencia", "Asistencia de dirección", "Honorarios no académicos", "Otros honorarios no académicos",
      "Gastos operacionales", "Bienes y servicios", "Gastos operacionales / Bienes y servicios", "Software", "Software y licencias",
    ];
    const automaticGroups = new Map<string, number[]>();
    for (const { budget, flow } of entries) {
      if (!budget.normalizeSharedCosts) continue;
      const manualIncluded = sum(budget.manualItems
        .filter((item) => automaticCategories.includes(item.category))
        .map((item) => manualItemAmountForYear(item, budget, year)));
      const amount = Math.max(0, flow.nonAcademicHonoraria + flow.operational + flow.software - manualIncluded);
      const current = automaticGroups.get(budget.program.id) ?? [];
      current.push(amount);
      automaticGroups.set(budget.program.id, current);
    }
    const automaticAvoided = sum([...automaticGroups.values()].map((amounts) => Math.max(0, sum(amounts) - Math.max(...amounts))));

    const manualGroups = new Map<string, number[]>();
    for (const { budget } of entries) {
      if (!budget.normalizeSharedCosts) continue;
      for (const item of budget.manualItems.filter((candidate) => candidate.costType === "Compartido con otras cohortes")) {
        const amount = manualItemAmountForYear(item, budget, year);
        if (amount <= 0) continue;
        const key = `${budget.program.id}|${year}|${item.category}|${normalizedName(item.name)}`;
        const current = manualGroups.get(key) ?? [];
        current.push(amount);
        manualGroups.set(key, current);
      }
    }
    const manualAvoided = sum([...manualGroups.values()].map((amounts) => Math.max(0, sum(amounts) - Math.max(...amounts))));
    const duplicateAvoided = automaticAvoided + manualAvoided;
    const normalizedExpenses = grossExpenses - duplicateAvoided;
    return { year, grossIncome, grossExpenses, normalizedExpenses, duplicateAvoided, netFlow: grossIncome - normalizedExpenses };
  });
}

function groupFromBudgets(
  id: string,
  label: string,
  kind: ConsolidationGroup["kind"],
  programTypes: ProgramType[],
  scope: ConsolidationScope,
  budgets: CohortBudget[],
  parameters: InstitutionalParameters,
): ConsolidationGroup {
  return { id, label, kind, programTypes, scope, budgetCount: budgets.length, rows: consolidateBudgets(budgets, parameters) };
}

export function buildConsolidationGroups(budgets: CohortBudget[], parameters: InstitutionalParameters): ConsolidationGroup[] {
  const identified=budgets.map(b=>({...b,programId:b.program.id}));
  const active = selectCohorts(identified,"ACTIVE").selected;
  const approved = selectCohorts(identified,"APPROVED").selected;

  const programGroups = [...new Map(active.map((budget) => [budget.program.id, budget.program])).values()]
    .sort((a, b) => a.code.localeCompare(b.code, "es"))
    .flatMap((program) => {
      const programBudgets = active.filter((budget) => budget.program.id === program.id);
      const approvedBudgets = approved.filter((budget) => budget.program.id === program.id);
      return [
        groupFromBudgets(`program-${program.id}`, `${program.code} · ${program.name} · Activos`, "PROGRAM", [program.type], "ACTIVE", programBudgets, parameters),
        groupFromBudgets(`program-approved-${program.id}`, `${program.code} · ${program.name} · Aprobados`, "PROGRAM", [program.type], "APPROVED", approvedBudgets, parameters),
      ];
    });

  const academic = active.filter((budget) => budget.program.type === "DOCTORADO" || budget.program.type === "MAGISTER_ACADEMICO");
  const professional = active.filter((budget) => budget.program.type === "MAGISTER_PROFESIONAL");
  const allTypes: ProgramType[] = ["DOCTORADO", "MAGISTER_ACADEMICO", "MAGISTER_PROFESIONAL", "OTRO"];

  return [
    groupFromBudgets("institutional-approved", "Consolidado institucional · Aprobados", "INSTITUTIONAL", allTypes, "APPROVED", approved, parameters),
    groupFromBudgets("institutional-active", "Consolidado institucional · Activos", "INSTITUTIONAL", allTypes, "ACTIVE", active, parameters),
    groupFromBudgets("academic", "Programas académicos · Activos", "ACADEMIC", ["DOCTORADO", "MAGISTER_ACADEMICO"], "ACTIVE", academic, parameters),
    groupFromBudgets("professional", "Programas profesionales · Activos", "PROFESSIONAL", ["MAGISTER_PROFESIONAL"], "ACTIVE", professional, parameters),
    ...programGroups,
  ];
}

export type ExerciseScope = "WORK" | "APPROVED";
export const PENDING_COST_CENTER = "__PENDING__";
export function exerciseCostCenter(budget:CohortBudget,year:number){
  const item=budget.historicalCostCenters?.[String(year)];
  return item?.code.trim()&&item.evidence.trim()?item:null;
}
export function exerciseSelection(budgets:CohortBudget[],scope:ExerciseScope){
  return selectCohorts(budgets.map(b=>({...b,programId:b.program.id})),scope);
}
export function exerciseYears(budgets:CohortBudget[],parameters:InstitutionalParameters){
  return [...new Set(budgets.filter(b=>!b.deletedAt).flatMap(b=>[...calculateBudget(b,parameters).years,...b.manualItems.map(i=>i.year),...b.externalIncome.map(i=>i.year)]))].sort((a,b)=>b-a);
}
export function exerciseConsolidation(budgets:CohortBudget[],parameters:InstitutionalParameters,year:number,scope:ExerciseScope,programId="",center=""){
  const selection=exerciseSelection(budgets.filter(b=>!programId||b.program.id===programId),scope);
  const rows=selection.selected.flatMap(b=>{
    const cc=exerciseCostCenter(b,year);
    if(center&&(cc?.code??PENDING_COST_CENTER)!==center)return [];
    const flow=calculateBudget(b,parameters).annualFlows.find(f=>f.year===year);
    if(!flow||(!flow.totalIncome&&!flow.totalExpenses))return [];
    const income=Math.round(flow.totalIncome),expenses=Math.round(flow.totalExpenses);
    return [{budgetId:b.id,cohortId:b.cohortId??b.id,cohort:b.cohortName,programId:b.program.id,programCode:b.program.code,start:`${b.startYear}-${b.startSemester}S`,academicVersion:b.programVersionLabel,revision:b.cohortRevision??1,editVersion:b.version,status:b.status,center:cc?.code??PENDING_COST_CENTER,evidence:cc?.evidence??"",income,expenses,net:income-expenses}];
  });
  const totals=rows.reduce((t,r)=>({income:t.income+r.income,expenses:t.expenses+r.expenses,net:t.net+r.net}),{income:0,expenses:0,net:0});
  const centers=[...new Set(rows.map(r=>r.center))].map(code=>({code,...rows.filter(r=>r.center===code).reduce((t,r)=>({income:t.income+r.income,expenses:t.expenses+r.expenses,net:t.net+r.net}),{income:0,expenses:0,net:0})}));
  // No new proration: the exercise displays original cohort amounts. Legacy normalization remains in the existing institutional view.
  const obligations=selection.selected.flatMap(b=>{
    if(center&&(exerciseCostCenter(b,year)?.code??PENDING_COST_CENTER)!==center)return [];
    const result=calculateBudget(b,parameters);
    if(result.annualFlows.some(f=>f.year===year))return [];
    return [...b.manualItems.filter(i=>i.year===year).map(i=>({budgetId:b.id,cohort:b.cohortName,label:i.name,amount:i.amount,kind:"Gasto fuera del flujo"})),...b.externalIncome.filter(i=>i.year===year).map(i=>({budgetId:b.id,cohort:b.cohortName,label:i.description,amount:i.amountPerStudent*(i.type==="Financiamiento institucional"?1:i.students),kind:"Ingreso fuera del flujo"}))];
  });
  const legacy=selection.selected.filter(b=>b.legacyCohortIdentity||!b.cohortId);
  const ambiguous=legacy.filter(b=>selection.selected.some(other=>other.id!==b.id&&other.program.id===b.program.id&&other.startYear===b.startYear&&other.startSemester===b.startSemester));
  return {year,scope,programId,center,rows,totals,centers,obligations,ambiguous,excluded:selection.excluded};
}
