import { calculateBudget, resolvedAnnualOverrideForYear } from "./budget-engine";
import { getActivePeriods } from "./periods";
import { manualItemAmountForYear } from "../finance/cost-engine";
import { selectCohorts, type ProrationScope, type ProrationSource, type ProrationCohort } from "./explicit-proration";
import type { CohortBudget, InstitutionalParameters } from "./types";

const money = (value:number) => Math.round(value);
const periodKey = (year:number, semester:number) => `${year}-${semester}S`;

export function programProrationInputs(budgets:CohortBudget[], parameters:InstitutionalParameters, programId:string, scope:ProrationScope) {
  // La simulación no vuelve a computar ni a prorratear un flujo documental.
  const programBudgets=budgets.filter(b=>b.program.id===programId);
  const key=(b:CohortBudget)=>`${b.startYear}-${b.startSemester}-${b.programVersionLabel}`;
  const officialKeys=new Set(programBudgets.filter(b=>b.officialMemo&&!b.deletedAt).map(key));
  const selection = selectCohorts(programBudgets.filter(b=>!officialKeys.has(key(b))).map(b=>({...b,programId:b.program.id})),scope);
  const sources:ProrationSource[]=[];
  const cohorts:ProrationCohort[]=selection.selected.map(b=>{
    const periods=getActivePeriods(b.startYear,b.startSemester,b.durationSemesters);
    const result=calculateBudget(b,parameters);
    for(const flow of result.annualFlows){
      const year=flow.year, o=resolvedAnnualOverrideForYear(b,parameters,year);
      // Each annual staff/operating field is a distinct candidate, never grouped automatically.
      const bases:[string,string,number][]=[
        ["direction","Dirección",o.annualDirection*(o.directionProrated?o.directionAllocationRate:1)],
        ["assistance","Asistencia",o.annualAssistance*(o.assistanceProrated?o.assistanceAllocationRate:1)],
        ["other-staff","Otros honorarios no académicos",o.annualOtherNonAcademicHonoraria*(o.otherNonAcademicProrated?o.otherNonAcademicAllocationRate:1)],
        ["operation","Gastos operacionales",o.annualOperational],["software","Software y licencias",o.annualSoftware],
        ["diffusion","Difusión",o.annualDiffusion],["congresses","Congresos y pasantías",o.annualCongressesInternships],
        ["books","Libros y publicaciones",o.annualBooksPublications],["travel","Pasajes y fletes",o.annualTravelFreight],
        ["per-diem","Viáticos",o.annualPerDiem],["food","Alimentos y bebidas",o.annualFoodBeverages],["other","Otros costos",o.annualOtherCosts]
      ];
      for(const [id,label,amount] of bases)if(money(amount)>0)sources.push({id:JSON.stringify([b.id,"base",id,year]),cohortId:b.id,period:String(year),amount:money(amount),label});
      // Only manual items explicitly classified as shared can become a source. No name/category deduplication.
      for(const item of b.manualItems.filter(i=>i.costType==="Compartido con otras cohortes")){
        if(item.periodicity==="Semestral"){
          const start=item.year*2+(item.semester??1);
          for(const p of periods.filter(p=>p.year===year&&p.year*2+p.semester>=start)){
            const period=periodKey(p.year,p.semester);
            if(money(item.amount)>0)sources.push({id:JSON.stringify([b.id,"item",item.id,period]),cohortId:b.id,period,amount:money(item.amount),label:item.name});
          }
        }else{
          const amount=money(manualItemAmountForYear(item,b,year));
          if(amount>0)sources.push({id:JSON.stringify([b.id,"item",item.id,year]),cohortId:b.id,period:String(year),amount,label:item.name});
        }
      }
    }
    return {id:b.id,programId,activePeriods:periods.map(p=>periodKey(p.year,p.semester)),flows:result.annualFlows.map(f=>({year:f.year,income:money(f.totalIncome),expenses:money(f.totalExpenses)}))};
  });
  return {budgets:selection.selected,excluded:selection.excluded,cohorts,sources};
}
