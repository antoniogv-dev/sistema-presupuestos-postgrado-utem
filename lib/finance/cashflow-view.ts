import type { AnnualFlow, BudgetAnnualOverride, BudgetResult, CohortBudget, InstitutionalParameters, SemesterRevenueTrace } from "../calculations/types";
import { resolvedAnnualOverrideForYear } from "../calculations/budget-engine";
import { calculateAnnualCosts, manualItemAmountForYear, type AnnualCostProjection } from "./cost-engine";

export type CashflowViewMode = "SEMESTER" | "ANNUAL" | "CYCLE";

type NumericAnnualFlowKey = {
  [K in keyof AnnualFlow]-?: NonNullable<AnnualFlow[K]> extends number ? K : never
}[keyof AnnualFlow];

export interface AdaptiveCashflowColumn {
  key: string;
  label: string;
  values: Partial<Record<NumericAnnualFlowKey, number>>;
}

const allocatedAnnualFields = [
  "directTeachingCost",
  "synchronousTeachingCost",
  "asynchronousTeachingCost",
  "sharedCourseSavings",
  "replacementTeachingCost",
  "thesisGuidanceCost",
  "academicHonoraria",
  "otherNonAcademicHonoraria",
  "nonAcademicHonoraria",
  "direction",
  "assistance",
  "operational",
  "software",
  "diffusion",
  "maintenanceScholarships",
  "scholarshipsAndAid",
  "equipment",
  "otherExpenses",
  "congressesInternships",
  "booksPublications",
  "travelFreight",
  "perDiem",
  "foodBeverages",
  "otherCosts",
  "thesisStudents",
  "graduatingStudents",
] as const satisfies readonly (keyof AnnualCostProjection)[];

function annualValues(flow: AnnualFlow): AdaptiveCashflowColumn["values"] {
  const values: AdaptiveCashflowColumn["values"] = {};
  for (const [key, value] of Object.entries(flow)) {
    if (typeof value === "number") values[key as NumericAnnualFlowKey] = value;
  }
  return values;
}

function lineForPeriod(result: BudgetResult, year: number, semester: 1 | 2): SemesterRevenueTrace | undefined {
  return result.revenueLedger.find((line) => line.year === year && line.semester === semester);
}

export interface CashflowAllocationContext { budget:CohortBudget; parameters:InstitutionalParameters; }
const annualBaseFields = ["annualDirection","annualAssistance","annualOtherNonAcademicHonoraria","annualOperational","annualSoftware","annualDiffusion","annualCongressesInternships","annualBooksPublications","annualTravelFreight","annualPerDiem","annualFoodBeverages","annualOtherCosts"] as const;

/** Use the existing annual calculation as the authoritative total. Estimate its timing
 * using the actual semester records and explicitly dated items, not a flat half-year split.
 * Annual-only amounts are divided among active periods; no monthly cash collection is implied. */
function semesterCostWeights(context:CashflowAllocationContext,year:number,periods:BudgetResult["periods"]):AnnualCostProjection[] {
  const {budget,parameters}=context;
  const original=resolvedAnnualOverrideForYear(budget,parameters,year);
  const override:BudgetAnnualOverride={...original};
  for(const field of annualBaseFields)override[field]=original[field]/periods.length;
  return periods.map(period=>{
    const manualItems=budget.manualItems.flatMap(item=>{
      const annualAmount=manualItemAmountForYear(item,budget,year);
      if(!annualAmount)return [];
      let amount=annualAmount/periods.length;
      if(item.periodicity==="Semestral"){
        amount=year*2+period.semester>=item.year*2+(item.semester??1)?Math.max(0,item.amount):0;
      }else if(item.periodicity==="Único" && item.semester && periods.some(p=>p.semester===item.semester)){
        amount=period.semester===item.semester?annualAmount:0;
      }
      return amount>0?[{...item,year,semester:period.semester,periodicity:"Único" as const,amount}]:[];
    });
    const local={...budget,manualItems,sharedCourses:(budget.sharedCourses??[]).filter(rule=>rule.year===year&&rule.semester===period.semester)};
    const semesters=budget.semesters.filter(s=>s.year===year&&s.semester===period.semester);
    return calculateAnnualCosts(local,year,semesters,override,parameters);
  });
}

function spread(total:number,weights:number[]):number[]{
  if(!weights.length)return [];
  const positive=weights.map(w=>Number.isFinite(w)?Math.max(0,w):0);
  const sum=positive.reduce((a,b)=>a+b,0);
  const portions=positive.map(w=>total*(sum>0?w/sum:1/positive.length));
  // Assign floating-point residual to a period that has an allocation.
  let last=-1; for(let i=0;i<positive.length;i++)if(positive[i]>0)last=i;
  const i=last>=0?last:positive.length-1;
  portions[i]+=total-portions.reduce((a,b)=>a+b,0);
  return portions;
}

function semesterColumns(result: BudgetResult, context?:CashflowAllocationContext): AdaptiveCashflowColumn[] {
  const columns: AdaptiveCashflowColumn[] = [];
  let accumulated = result.annualFlows[0]?.startingCarryover ?? 0;
  for(const annual of result.annualFlows){
    const periods=result.periods.filter(p=>p.year===annual.year);
    if(!periods.length)continue;
    const revenues=periods.map(p=>lineForPeriod(result,p.year,p.semester));
    const weights=context?semesterCostWeights(context,annual.year,periods):null;
    const allocation = (field:typeof allocatedAnnualFields[number])=>spread(annual[field],periods.map((_,i)=>weights?.[i]?.[field]??1));
    const costAllocations=new Map(allocatedAnnualFields.map(field=>[field,allocation(field)]));
    const overheadWeights=revenues.map(r=>r?Math.max(0,r.grossTuition-r.tuitionDiscounts-r.badDebt):0);
    const overheadBases=spread(annual.overheadBase,overheadWeights);
    const central=spread(annual.centralOverhead,overheadWeights),faculty=spread(annual.facultyOverhead,overheadWeights);
    const externalWeights=(institutional:boolean)=>periods.map((p,i)=>context?context.budget.externalIncome.filter(item=>item.year===p.year&&(item.type==="Financiamiento institucional")===institutional&&(item.semester===p.semester||(i===0&&!periods.some(active=>active.semester===item.semester)))).reduce((s,item)=>s+Math.max(0,item.amountPerStudent)*(institutional?1:Math.max(0,item.students)),0):1);
    const external=spread(annual.externalIncome,externalWeights(false)),financing=spread(annual.institutionalFinancing,externalWeights(true)),other=spread(annual.otherIncome,periods.map(()=>1));
    for(const [i,period] of periods.entries()){
      const revenue=revenues[i];
      const values:AdaptiveCashflowColumn["values"]={
        year:period.year,activeSemesters:1,annualTuition:annual.annualTuition,
        tuitionFactor:revenue?.tuitionShare??0,tuitionDistributionShare:revenue?.tuitionShare??0,
        grossTuition:revenue?.grossTuition??0,discounts:revenue?.tuitionDiscounts??0,internalTuitionScholarships:revenue?.internalTuitionScholarships??0,
        tuitionAfterBenefits:revenue?.tuitionAfterBenefits??0,badDebt:revenue?.badDebt??0,netTuitionIncome:revenue?.netTuitionIncome??0,
        grossEnrollmentFee:revenue?.grossEnrollmentFee??0,enrollmentDiscounts:revenue?.enrollmentDiscounts??0,netEnrollmentFee:revenue?.netEnrollmentFee??0,recognizedEnrollmentFee:revenue?.recognizedEnrollmentFee??0,
        equivalentEnrollments:annual.annualTuition*annual.tuitionFactor>0?(revenue?.tuitionAfterBenefits??0)/(annual.annualTuition*annual.tuitionFactor):0,
        externalIncome:external[i],institutionalFinancing:financing[i],otherIncome:other[i],
        overheadBase:overheadBases[i],centralOverheadRate:annual.centralOverheadRate,facultyOverheadRate:annual.facultyOverheadRate,centralOverhead:central[i],facultyOverhead:faculty[i],
      };
      for(const field of allocatedAnnualFields)values[field]=costAllocations.get(field)?.[i]??0;
      const n=(key:NumericAnnualFlowKey)=>values[key]??0;
      values.roundedEquivalentStudents=Math.ceil(n("equivalentEnrollments"));
      // Rebuild subtotals from exactly the same components displayed to the user.
      values.academicHonoraria=n("directTeachingCost")+n("replacementTeachingCost")+n("thesisGuidanceCost");
      values.nonAcademicHonoraria=n("direction")+n("assistance")+n("otherNonAcademicHonoraria");
      values.otherExpenses=n("operational")+n("software")+n("diffusion")+n("congressesInternships")+n("booksPublications")+n("travelFreight")+n("perDiem")+n("foodBeverages")+n("otherCosts");
      values.totalExpenses=n("academicHonoraria")+n("nonAcademicHonoraria")+n("otherExpenses")+n("equipment")+n("scholarshipsAndAid")+central[i]+faculty[i];
      values.totalIncome=n("netTuitionIncome")+n("recognizedEnrollmentFee")+external[i]+financing[i]+other[i];
      values.netFlow=n("totalIncome")-n("totalExpenses");
      values.startingCarryover=accumulated;accumulated+=values.netFlow;values.accumulatedFlow=accumulated;
      values.operatingMargin=n("totalIncome")!==0?values.netFlow/n("totalIncome"):0;
      columns.push({key:`${period.year}-${period.semester}`,label:`${period.year}-${period.semester}S`,values});
    }
  }
  return columns;
}

function cycleColumn(result: BudgetResult): AdaptiveCashflowColumn[] {
  if (!result.annualFlows.length) return [];
  const values: AdaptiveCashflowColumn["values"] = {};
  const keys = new Set<NumericAnnualFlowKey>();
  for (const flow of result.annualFlows) {
    for (const [key, value] of Object.entries(flow)) if (typeof value === "number") keys.add(key as NumericAnnualFlowKey);
  }
  for (const key of keys) {
    if (key === "startingCarryover") {
      values[key] = result.annualFlows[0]?.startingCarryover ?? 0;
    } else if (key === "accumulatedFlow") {
      values[key] = result.annualFlows.at(-1)?.accumulatedFlow ?? 0;
    } else if (key === "centralOverheadRate" || key === "facultyOverheadRate" || key === "operatingMargin" || key === "annualTuition" || key === "year") {
      values[key] = 0;
    } else {
      values[key] = result.annualFlows.reduce((sum, flow) => sum + Number(flow[key] ?? 0), 0);
    }
  }
  values.totalIncome = result.annualFlows.reduce((sum, flow) => sum + flow.totalIncome, 0);
  values.totalExpenses = result.annualFlows.reduce((sum, flow) => sum + flow.totalExpenses, 0);
  values.netFlow = result.annualFlows.reduce((sum, flow) => sum + flow.netFlow, 0);
  values.accumulatedFlow = result.finalAccumulatedFlow;
  values.equivalentEnrollments = result.pricing.programTotalTuition>0 ? (values.tuitionAfterBenefits??0)/result.pricing.programTotalTuition : 0;
  values.roundedEquivalentStudents = Math.ceil(values.equivalentEnrollments);
  return [{ key: "cycle", label: "Ciclo completo", values }];
}

export function buildAdaptiveCashflowColumns(result: BudgetResult, mode: CashflowViewMode, context?:CashflowAllocationContext): AdaptiveCashflowColumn[] {
  if (mode === "SEMESTER") return semesterColumns(result,context);
  if (mode === "CYCLE") return cycleColumn(result);
  return result.annualFlows.map((flow) => ({ key: String(flow.year), label: String(flow.year), values: annualValues(flow) }));
}

export function adaptiveCashflowValues(columns: AdaptiveCashflowColumn[], field: NumericAnnualFlowKey): number[] {
  return columns.map((column) => Number(column.values[field] ?? 0));
}

export function adaptiveCashflowReconciliation(result: BudgetResult, context?:CashflowAllocationContext) {
  const semester = semesterColumns(result,context);
  const annualIncome = result.annualFlows.reduce((sum, flow) => sum + flow.totalIncome, 0);
  const annualExpenses = result.annualFlows.reduce((sum, flow) => sum + flow.totalExpenses, 0);
  const annualNet = result.annualFlows.reduce((sum, flow) => sum + flow.netFlow, 0);
  return {
    semesterIncome: adaptiveCashflowValues(semester, "totalIncome").reduce((sum, value) => sum + value, 0),
    semesterExpenses: adaptiveCashflowValues(semester, "totalExpenses").reduce((sum, value) => sum + value, 0),
    semesterNet: adaptiveCashflowValues(semester, "netFlow").reduce((sum, value) => sum + value, 0),
    annualIncome,
    annualExpenses,
    annualNet,
  };
}
