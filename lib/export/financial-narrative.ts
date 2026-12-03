import { formatCLP, formatPercent } from "../calculations/currency";
import { calculateBudget, effectiveBadDebtRate, resolvedAnnualOverrideForYear } from "../calculations/budget-engine";
import type { BudgetResult, CohortBudget, InstitutionalParameters } from "../calculations/types";

export interface NarrativeSection { heading: string; paragraphs: string[]; }
export interface NarrativeTable { title: string; headers: string[]; rows: string[][]; }
export interface FinancialNarrative { title: string; sections: NarrativeSection[]; comparisonTable?: NarrativeTable; }

export interface CohortEconomicSnapshot {
  label: string;
  startYear: number;
  startSemester: 1 | 2;
  initialStudents: number;
  activeStudents: number;
  grossTuition: number;
  discountsAndScholarships: number;
  badDebt: number;
  netIncome: number;
  incomePerStudent: number | null;
  totalExpenses: number;
  costPerStudent: number | null;
  economicResult: number;
  resultPerStudent: number | null;
  margin: number | null;
}

const money = (value: number) => formatCLP(Math.round(value));
const pct = (value: number) => formatPercent(value);
const qty = (value: number, decimals = 1) => value.toLocaleString("es-CL", { maximumFractionDigits: decimals });
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

function safePerStudent(value: number, students: number): number | null {
  return students > 0 ? value / students : null;
}
function moneyOrNA(value: number | null): string { return value == null ? "No informado" : money(value); }
function pctOrNA(value: number | null): string { return value == null ? "No comparable" : pct(value); }
function periodRank(year: number, semester: 1 | 2): number { return year * 2 + semester; }
function variation(current: number, previous: number): number | null { return Math.abs(previous) < 0.000001 ? null : (current - previous) / Math.abs(previous); }
function variationText(current: number, previous: number): string {
  const value = variation(current, previous);
  if (value == null) return "no es comparable por tener una base anterior igual a cero";
  const sign = value > 0 ? "+" : "";
  return `${sign}${pct(value)}`;
}

export function cohortEconomicSnapshot(budget: CohortBudget, result: BudgetResult): CohortEconomicSnapshot {
  const initialStudents = Math.max(0, budget.initialStudents);
  const activeStudents = Math.max(0, budget.semesters.at(-1)?.activeStudents ?? initialStudents);
  const grossTuition = sum(result.annualFlows.map((flow) => flow.grossTuition));
  const discountsAndScholarships = sum(result.annualFlows.map((flow) => flow.discounts + flow.internalTuitionScholarships));
  const badDebt = sum(result.annualFlows.map((flow) => flow.badDebt));
  const netIncome = sum(result.annualFlows.map((flow) => flow.totalIncome));
  const totalExpenses = sum(result.annualFlows.map((flow) => flow.totalExpenses));
  const economicResult = netIncome - totalExpenses;
  return {
    label: `Cohorte ${budget.startYear}-${budget.startSemester}S`,
    startYear: budget.startYear,
    startSemester: budget.startSemester,
    initialStudents,
    activeStudents,
    grossTuition,
    discountsAndScholarships,
    badDebt,
    netIncome,
    incomePerStudent: safePerStudent(netIncome, initialStudents),
    totalExpenses,
    costPerStudent: safePerStudent(totalExpenses, initialStudents),
    economicResult,
    resultPerStudent: safePerStudent(economicResult, initialStudents),
    margin: Math.abs(netIncome) > 0.000001 ? economicResult / netIncome : null,
  };
}

/**
 * Serie histórica para el PDF. Se comparan sólo cohortes anteriores aprobadas
 * del mismo programa y se conserva una única revisión por cohorte.
 */
export function buildHistoricalCohortSnapshots(
  currentBudget: CohortBudget,
  allBudgets: CohortBudget[],
  parameters: InstitutionalParameters,
  maxPrevious = 4,
): CohortEconomicSnapshot[] {
  const currentRank = periodRank(currentBudget.startYear, currentBudget.startSemester);
  const approved = allBudgets.filter((candidate) =>
    candidate.id !== currentBudget.id
    && candidate.program.id === currentBudget.program.id
    && candidate.status === "Aprobado"
    && !candidate.deletedAt
    && periodRank(candidate.startYear, candidate.startSemester) < currentRank,
  );
  const byCohort = new Map<string, CohortBudget>();
  for (const candidate of approved) {
    const key = `${candidate.startYear}-${candidate.startSemester}`;
    const prior = byCohort.get(key);
    if (!prior || candidate.version > prior.version || (candidate.version === prior.version && (candidate.updatedAt ?? candidate.createdAt) > (prior.updatedAt ?? prior.createdAt))) {
      byCohort.set(key, candidate);
    }
  }
  return [...byCohort.values()]
    .sort((a, b) => periodRank(b.startYear, b.startSemester) - periodRank(a.startYear, a.startSemester))
    .slice(0, Math.max(0, maxPrevious))
    .sort((a, b) => periodRank(a.startYear, a.startSemester) - periodRank(b.startYear, b.startSemester))
    .map((budget) => cohortEconomicSnapshot(budget, calculateBudget(budget, parameters)));
}

function annualIncomeDetail(budget: CohortBudget, result: BudgetResult, parameters: InstitutionalParameters): string {
  return result.annualFlows.map((flow) => {
    const annual = resolvedAnnualOverrideForYear(budget, parameters, flow.year);
    const tuitionBasis = budget.tuitionPricingMode === "PROGRAM_TOTAL"
      ? `participación ${(flow.tuitionDistributionShare * 100).toLocaleString("es-CL", { maximumFractionDigits: 2 })}% del arancel total de ${money(budget.programTotalTuition ?? 0)}`
      : `arancel ${money(annual.annualTuition)} por estudiante`;
    return `${flow.year}: ${tuitionBasis}, arancel bruto ${money(flow.grossTuition)}, descuentos y becas ${money(flow.discounts + flow.internalTuitionScholarships)}, incobrabilidad ${money(flow.badDebt)} e ingresos netos ${money(flow.totalIncome)}`;
  }).join("; ");
}

function costGroups(result: BudgetResult) {
  const teaching = sum(result.annualFlows.map((flow) => flow.directTeachingCost + flow.replacementTeachingCost));
  const academic = sum(result.annualFlows.map((flow) => flow.thesisGuidanceCost));
  const administrative = sum(result.annualFlows.map((flow) => flow.nonAcademicHonoraria));
  const marketing = sum(result.annualFlows.map((flow) => flow.diffusion));
  const total = sum(result.annualFlows.map((flow) => flow.totalExpenses));
  const other = Math.max(0, total - teaching - academic - administrative - marketing);
  return { teaching, academic, administrative, marketing, other, total };
}

function comparisonTable(history: CohortEconomicSnapshot[], current: CohortEconomicSnapshot): NarrativeTable | undefined {
  if (!history.length) return undefined;
  const series = [...history, current].slice(-5);
  return {
    title: "Evolución de los principales indicadores",
    headers: ["Indicador", ...series.map((item) => item.label.replace("Cohorte ", ""))],
    rows: [
      ["Matriculados", ...series.map((item) => qty(item.initialStudents, 0))],
      ["Ingresos netos", ...series.map((item) => money(item.netIncome))],
      ["Ingreso por alumno", ...series.map((item) => moneyOrNA(item.incomePerStudent))],
      ["Costos totales", ...series.map((item) => money(item.totalExpenses))],
      ["Costo por alumno", ...series.map((item) => moneyOrNA(item.costPerStudent))],
      ["Resultado económico", ...series.map((item) => money(item.economicResult))],
      ["Margen económico %", ...series.map((item) => pctOrNA(item.margin))],
      ["Becas y descuentos", ...series.map((item) => money(item.discountsAndScholarships))],
    ],
  };
}

export function buildFinancialNarrative(
  budget: CohortBudget,
  result: BudgetResult,
  parameters: InstitutionalParameters,
  history: CohortEconomicSnapshot[] = [],
): FinancialNarrative {
  const current = cohortEconomicSnapshot(budget, result);
  const lastPeriod = result.periods.at(-1);
  const periodText = lastPeriod ? `${budget.startYear}-${budget.startSemester}S a ${lastPeriod.year}-${lastPeriod.semester}S` : `${budget.startYear}-${budget.startSemester}S`;
  const enrollmentGross = sum(result.annualFlows.map((flow) => flow.grossEnrollmentFee));
  const enrollmentRecognized = sum(result.annualFlows.map((flow) => flow.recognizedEnrollmentFee));
  const institutionalFinancing = sum(result.annualFlows.map((flow) => flow.institutionalFinancing));
  const badDebtRate = effectiveBadDebtRate(budget, parameters);
  const externalIncome = sum(result.annualFlows.map((flow) => flow.externalIncome + flow.otherIncome));
  const groups = costGroups(result);
  const previous = history.at(-1);

  const modality = budget.deliveryModality === "SEMIPRESENCIAL" ? "semipresencial" : budget.deliveryModality === "E_LEARNING" ? "e-learning" : "presencial";
  const pricingContext = budget.tuitionPricingMode === "PROGRAM_TOTAL"
    ? `La estructura financiera contempla un arancel total del programa de ${money(budget.programTotalTuition ?? 0)}, distribuido entre los semestres según la formulación.`
    : "La estructura de cobro considera arancel anual.";
  const activeByYear = result.years.map((year) => {
    const periods = budget.semesters.filter((semester) => semester.year === year);
    return periods.length ? Math.max(...periods.map((semester) => semester.activeStudents)) : 0;
  });
  const studentDetail = result.years.map((year, index) => `${activeByYear[index]} en ${year}`).join("; ");
  const antecedents = `La presente proyección presupuestaria corresponde a la versión ${budget.programVersionLabel} del programa ${budget.program.name} (${budget.program.code}), en modalidad ${modality}. Se considera el inicio de la cohorte en ${budget.startYear}-${budget.startSemester}S y una duración de ${budget.durationSemesters} semestres (${periodText}), conforme a la programación académica y presupuestaria registrada. La estimación contempla ${current.initialStudents} estudiantes al inicio, con la siguiente proyección de estudiantes activos por año: ${studentDetail}. Al término del ciclo se proyectan ${current.activeStudents} estudiantes. ${pricingContext}`;
  const discounts = budget.discounts.filter((discount) => (discount.target ?? "TUITION") === "TUITION" && discount.students > 0 && discount.percentage > 0);
  const discountDetail = discounts.length ? ` Los grupos de descuento de arancel registrados corresponden a ${discounts.map((discount) => `${discount.students} estudiantes con ${pct(discount.percentage)}`).join("; ")}. Los grupos pueden corresponder a distintos períodos, por lo que no representan necesariamente estudiantes distintos.` : "";
  const incomeParts = [
    `La proyección considera ingresos brutos por aranceles de ${money(current.grossTuition)} durante el ciclo completo, sobre los cuales se aplican becas y descuentos por ${money(current.discountsAndScholarships)} y una incobrabilidad estimada de ${pct(badDebtRate)}, equivalente a ${money(current.badDebt)}. La matrícula bruta proyectada alcanza ${money(enrollmentGross)}${enrollmentRecognized > 0 ? `, de los cuales se reconocen ${money(enrollmentRecognized)} como ingreso del programa` : ", sin reconocimiento como ingreso del programa"}.${discountDetail}`,
    ...((externalIncome || institutionalFinancing) ? [`Se consideran, adicionalmente, ${money(externalIncome)} por otros ingresos y ${money(institutionalFinancing)} por financiamiento institucional.`] : []),
    `Bajo estos supuestos, los ingresos efectivos proyectados ascienden a ${money(current.netIncome)}, equivalentes a ${moneyOrNA(current.incomePerStudent)} por estudiante inicial. El overhead institucional se aplica exclusivamente al arancel neto sujeto a cobro, excluyendo la matrícula reconocida y el financiamiento institucional.`,
    `Detalle anual: ${annualIncomeDetail(budget, result, parameters)}.`,
  ];
  const costParts = [
    `Por su parte, los costos y gastos del programa se estiman en ${money(groups.total)} para el ciclo completo, equivalentes a ${moneyOrNA(current.costPerStudent)} por estudiante inicial. Comprenden costos de docencia por ${money(groups.teaching)}, guía o revisión de tesis por ${money(groups.academic)}, honorarios no académicos por ${money(groups.administrative)}, difusión por ${money(groups.marketing)} y otros costos, incluidos los gastos operacionales y el overhead institucional, por ${money(groups.other)}.`,
  ];
  const allocationDetail = result.years.flatMap((year) => {
    const override = resolvedAnnualOverrideForYear(budget, parameters, year);
    const items: string[] = [];
    if (override.directionProrated || override.directionAllocationRate < 0.999) items.push(`Dirección: ${pct(override.directionAllocationRate)}`);
    if (override.assistanceProrated || override.assistanceAllocationRate < 0.999) items.push(`Asistencia: ${pct(override.assistanceAllocationRate)}`);
    if (override.otherNonAcademicProrated || override.otherNonAcademicAllocationRate < 0.999) items.push(`otros honorarios no académicos: ${pct(override.otherNonAcademicAllocationRate)}`);
    return items.length ? [`${year}: ${items.join(", ")}`] : [];
  });
  if (allocationDetail.length) costParts.push(`Se incorporan los prorrateos de honorarios no académicos registrados en la formulación (${allocationDetail.join("; ")}).`);
  const balance = result.finalAccumulatedFlow;
  const carryover = result.annualFlows[0]?.startingCarryover ?? 0;
  const resultParts = [
    `En virtud de los antecedentes expuestos, el resultado económico proyectado para el ciclo asciende a ${money(current.economicResult)}, con un margen de ${pctOrNA(current.margin)} y un resultado de ${moneyOrNA(current.resultPerStudent)} por estudiante inicial. El flujo anual se distribuye de la siguiente manera: ${result.annualFlows.map((flow) => `${flow.year}: ingresos ${money(flow.totalIncome)}, costos ${money(flow.totalExpenses)} y resultado ${money(flow.netFlow)}`).join("; ")}.`,
    `${carryover !== 0 ? `La proyección incorpora un saldo inicial de ${money(carryover)}. ` : ""}El saldo final acumulado proyectado es ${balance > 0 ? "positivo" : balance < 0 ? "negativo" : "equilibrado"}, por ${money(Math.abs(balance))}. Estos resultados corresponden a los supuestos de la formulación y deberán actualizarse cuando se disponga de los antecedentes definitivos de matrícula y ejecución.`,
  ];

  let comparison: string;
  let variations: string;
  if (previous) {
    comparison = `La cohorte actual registra ${current.initialStudents} estudiante(s), frente a ${previous.initialStudents} en ${previous.label.toLowerCase()}. Los ingresos netos alcanzan ${money(current.netIncome)}, comparados con ${money(previous.netIncome)}; el ingreso promedio por alumno pasa de ${moneyOrNA(previous.incomePerStudent)} a ${moneyOrNA(current.incomePerStudent)}. Los costos totales pasan de ${money(previous.totalExpenses)} a ${money(current.totalExpenses)}, mientras que el resultado económico cambia de ${money(previous.economicResult)} a ${money(current.economicResult)} y el margen económico de ${pctOrNA(previous.margin)} a ${pctOrNA(current.margin)}.`;
    variations = `Respecto de ${previous.label.toLowerCase()}, la matrícula varía en ${variationText(current.initialStudents, previous.initialStudents)}, los ingresos netos en ${variationText(current.netIncome, previous.netIncome)} y los costos totales en ${variationText(current.totalExpenses, previous.totalExpenses)}. El ingreso por alumno cambia de ${moneyOrNA(previous.incomePerStudent)} a ${moneyOrNA(current.incomePerStudent)}, el costo por alumno de ${moneyOrNA(previous.costPerStudent)} a ${moneyOrNA(current.costPerStudent)}, y el resultado económico de ${money(previous.economicResult)} a ${money(current.economicResult)}. Las becas y descuentos pasan de ${money(previous.discountsAndScholarships)} a ${money(current.discountsAndScholarships)}.`;
  } else {
    comparison = "No se dispone de cohortes anteriores aprobadas del mismo programa que permitan una comparación histórica homogénea.";
    variations = "No corresponde calcular variaciones entre cohortes en esta formulación.";
  }

  const evolution = history.length
    ? `La serie histórica disponible incorpora ${history.length} cohorte(s) anterior(es) aprobada(s) del mismo programa, más la cohorte actual. La tabla siguiente resume matriculados, ingresos netos, ingresos y costos por alumno, costos totales, resultado económico, margen y becas o descuentos para un máximo de cinco cohortes.`
    : "Sin serie histórica comparable para presentar los indicadores.";

  return {
    title: "Análisis económico-financiero de la cohorte",
    sections: [
      { heading: "1. Antecedentes de la cohorte", paragraphs: [antecedents] },
      { heading: "2. Ingresos de la cohorte", paragraphs: incomeParts },
      { heading: "3. Costos del programa", paragraphs: costParts },
      { heading: "4. Resultado económico", paragraphs: resultParts },
      { heading: "5. Comparación con cohortes anteriores", paragraphs: [comparison] },
      { heading: "6. Evolución de los principales indicadores", paragraphs: [evolution] },
      { heading: "7. Variaciones entre cohortes", paragraphs: [variations] },
    ],
    comparisonTable: comparisonTable(history, current),
  };
}
