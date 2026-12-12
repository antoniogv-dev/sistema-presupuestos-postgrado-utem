import { describe, expect, it } from "vitest";
import { calculateBudget, hydrateAnnualOverrides } from "@/lib/calculations/budget-engine";
import { calculateBreakEvenEquivalentEnrollments } from "@/lib/calculations/break-even";
import { cohortIncomeMetrics } from "@/lib/calculations/cohort-income-metrics";
import { buildAdaptiveCashflowColumns, adaptiveCashflowReconciliation } from "@/lib/finance/cashflow-view";
import { demoBudgets, institutionalParameters } from "@/lib/demo-data";

function fixture(){
  const b=structuredClone(demoBudgets[0]);
  b.startYear=2027;b.startSemester=1;b.durationSemesters=2;b.initialStudents=10;
  b.tuitionPricingMode="PROGRAM_TOTAL";b.programTotalTuition=6000000;b.tuitionDistributionMode="PROPORTIONAL";
  b.enrollmentBillingMode="SINGLE_SPECIAL";b.singleEnrollmentFee=200000;b.enrollmentRecognitionRate=0;
  b.deliveryModality="PRESENCIAL";b.discounts=[{id:"d",name:"Descuento",percentage:0.2,students:10,startYear:2027,startSemester:1,endYear:2027,endSemester:2,target:"TUITION"}];
  b.scholarshipsEnabled=false;b.sharedCourses=[];b.externalIncome=[];b.manualItems=[];
  b.semesters=[1,2].map(s=>({...b.semesters[0],year:2027,semester:s as 1|2,activeStudents:10,graduatingStudents:s===2?10:0,directTeachingHours:s===1?100:200,synchronousTeachingHours:0,asynchronousTeachingHours:0,replacementTeachingHours:0,internalTuitionScholarshipStudents:0,maintenanceScholarshipStudents:0}));
  b.annualOverrides=[];
  return hydrateAnnualOverrides(b,institutionalParameters);
}
describe("Resumen financiero y flujo por período",()=>{
  it("distingue 10 personas de 8 equivalentes y concilia la meta con el equilibrio existente",()=>{
    const b=fixture(),r=calculateBudget(b,institutionalParameters),be=calculateBreakEvenEquivalentEnrollments(b,institutionalParameters);
    const m=cohortIncomeMetrics(r,b.initialStudents,be);
    expect(m.equivalent).toBeCloseTo(8);
    expect(m.afterBenefits).toBeCloseTo(48000000);
    expect(m.minimumEquivalent).toBeCloseTo(be.minimumEquivalentEnrollmentsExact!);
    expect(m.minimumBudgetIncome).toBeCloseTo(be.components.operationalIncome*be.minimumEquivalentEnrollmentsExact!/be.currentEquivalentEnrollments+be.components.nonOperationalIncome);
    expect(m.minimumStudentsAtMix).toBe(Math.ceil(10*be.minimumEquivalentEnrollmentsExact!/be.currentEquivalentEnrollments-1e-9));
  });
  it("asigna docencia desigual y tesis al semestre de graduación; concilia costos e ingresos",()=>{
    const b=fixture();b.externalIncome=[{id:"ext",type:"Ingreso extraordinario",description:"Prueba",year:2027,semester:2,students:1,amountPerStudent:1000000,source:"Ficticio"}];
    const r=calculateBudget(b,institutionalParameters),context={budget:b,parameters:institutionalParameters};
    const s=buildAdaptiveCashflowColumns(r,"SEMESTER",context),a=buildAdaptiveCashflowColumns(r,"ANNUAL",context)[0].values;
    expect(s[0].values.directTeachingCost).toBeCloseTo((a.directTeachingCost??0)/3);
    expect(s[1].values.directTeachingCost).toBeCloseTo((a.directTeachingCost??0)*2/3);
    expect(s[0].values.thesisGuidanceCost).toBe(0);
    expect(s[1].values.thesisGuidanceCost).toBeCloseTo(a.thesisGuidanceCost??0);
    expect(s.map(c=>c.values.externalIncome)).toEqual([0,1000000]);
    const check=adaptiveCashflowReconciliation(r,context);
    expect(check.semesterIncome).toBeCloseTo(check.annualIncome);
    expect(check.semesterExpenses).toBeCloseTo(check.annualExpenses);
    expect(s[1].values.accumulatedFlow).toBeCloseTo(r.finalAccumulatedFlow);
    expect(buildAdaptiveCashflowColumns(r,"CYCLE",context)[0].values.equivalentEnrollments).toBeCloseTo(8);
  });
  it("un gasto único fechado no se reparte por mitades",()=>{
    const b=fixture();b.manualItems=[{id:"item",name:"Prueba",description:"Ficticio",category:"Equipamiento",year:2027,semester:2,amount:1000001,costType:"Único de esta versión",periodicity:"Único"}];
    const r=calculateBudget(b,institutionalParameters);
    const s=buildAdaptiveCashflowColumns(r,"SEMESTER",{budget:b,parameters:institutionalParameters});
    expect(s.map(c=>c.values.equipment)).toEqual([0,1000001]);
  });
});
