import type { CohortBudget } from "../calculations/types";
import type { ProrationScope, ProrationSource } from "../calculations/explicit-proration";
import { allocateSharedCosts } from "../calculations/explicit-proration";
import { createTableWorkbookXlsx, type TableWorkbookSheet } from "./xlsx";

type ProrationResult=ReturnType<typeof allocateSharedCosts>;
type CohortLabel=Pick<CohortBudget,"id"|"cohortName"|"startYear"|"startSemester"|"status"|"version"|"programVersionLabel">;
const columns=["Año","Ingresos","Costos originales","Retiro de partidas de origen","Asignación compartida","Costos prorrateados","Resultado"];
const values=(r:ProrationResult["consolidated"][number])=>[r.year,r.income,r.originalExpenses,r.removed,r.allocated,r.expenses,r.net];

export function prorationWorkbookSheets(result:ProrationResult, cohorts:CohortLabel[], sources:ProrationSource[], scope:ProrationScope, onlyCohortId?:string):TableWorkbookSheet[]{
  const selected=onlyCohortId?cohorts.filter(b=>b.id===onlyCohortId):cohorts;
  if(onlyCohortId&&!selected.length)throw new Error("Cohorte no incluida.");
  const labels=new Map(cohorts.map(b=>[b.id,`${b.cohortName} · R${b.version}`]));
  const selectedIds=new Set(selected.map(b=>b.id));
  const details=onlyCohortId?result.details.filter(d=>d.allocations.some(a=>selectedIds.has(a.cohortId)&&(a.beneficiary||a.removed>0))):result.details;
  const detailSourceIds=new Set(details.flatMap(d=>d.sourceIds));
  const sheets:TableWorkbookSheet[]=[
    {name:onlyCohortId?"Resumen cohorte":"Consolidado",rows:[columns,...(onlyCohortId?result.rows.filter(r=>r.cohortId===onlyCohortId):result.consolidated).map(values)]},
    ...selected.map(b=>({name:`Cohorte ${b.startYear}-${b.startSemester}S`,rows:[columns,...result.rows.filter(r=>r.cohortId===b.id).map(values)]})),
    {name:"Detalle prorrateo",rows:[["Identificador","Gasto","Período","Monto base","Cohorte","Beneficiaria","Monto retirado","Monto asignado"],...details.flatMap(d=>d.allocations.map(a=>[d.id,d.label,d.period,d.amount,labels.get(a.cohortId)??a.cohortId,a.beneficiary?"Sí":"No",a.removed,a.allocated]))]},
    {name:"Partidas de origen",rows:[["Identificador gasto","Identificador partida","Cohorte","Período","Partida","Monto original"],...details.flatMap(d=>d.sourceIds.map(id=>{const s=sources.find(s=>s.id===id);return [d.id,id,labels.get(s?.cohortId??"")??s?.cohortId??"",s?.period??"",s?.label??"",s?.amount??0];})).filter(row=>detailSourceIds.has(String(row[1])))]},
    {name:"Alcance y revisiones",rows:[["Alcance",scope==="WORK"?"Trabajo: puede incluir borradores":"Simulación sólo con presupuestos aprobados (no aprobación del prorrateo)"],["Presupuesto original","No modificado; vista complementaria"],["Montos","Pesos enteros; el residuo se asigna por ID estable de cohorte."],["Cohorte","Inicio","Versión académica","Revisión interna","Estado"],...cohorts.map(b=>[b.cohortName,`${b.startYear}-${b.startSemester}S`,b.programVersionLabel,b.version,b.status])]},
  ];
  return sheets;
}

export function createProrationWorkbook(result:ProrationResult, cohorts:CohortLabel[], sources:ProrationSource[], scope:ProrationScope, onlyCohortId?:string){
  return createTableWorkbookXlsx("Prorrateo complementario de cohortes",prorationWorkbookSheets(result,cohorts,sources,scope,onlyCohortId));
}
