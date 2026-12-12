import { describe, expect, it } from "vitest";
import { demoBudget, institutionalParameters } from "@/lib/demo-data";
import { recalendarizeCohortBudget } from "@/lib/budgets/recalendarize";
import { exerciseConsolidation, PENDING_COST_CENTER, buildConsolidationGroups } from "@/lib/calculations/consolidation";
import { selectCohorts } from "@/lib/calculations/explicit-proration";
import { programProrationInputs } from "@/lib/calculations/program-proration";
import { createExerciseWorkbook, exerciseWorkbookSheets } from "@/lib/export/exercise-xlsx";
import type { CohortBudget } from "@/lib/calculations/types";
import { hasExistingImportCohort } from "@/lib/import/import-cohort-identity";
const parameters=institutionalParameters;
const program={...demoBudget.program,id:"mgp-ficticio",code:"MGPF",name:"Magíster en Gerencia Pública (ficticio)",costCenter:"ACTUAL-NO-RETROACTIVO"};
function budget(id:string,cohortId:string,year:number,semester:1|2,duration:number,revision:number,status:CohortBudget["status"],center:string|null="CC-RESPALDADO"):CohortBudget{
  const base={...structuredClone(demoBudget),program,discounts:[],externalIncome:[],manualItems:[],sharedCourses:[],initialStudents:10,normalizeSharedCosts:false,authorizedInitialCarryover:0};
  const b=recalendarizeCohortBudget(base,parameters,{startYear:year,startSemester:semester,durationSemesters:duration,initialStudents:10});
  return {...b,id,cohortId,cohortRevision:revision,cohortName:cohortId,programVersionLabel:"V-acad",status,version:1,historicalCostCenters:center?Object.fromEntries(b.annualOverrides.map(a=>[String(a.year),{code:center,evidence:"FICTICIO: respaldo anual"}])):{}};
}
const records=[
  budget("24a","2024-1S",2024,1,2,1,"Aprobado","CC-2024"),
  budget("24b","2024-2S",2024,2,2,1,"Aprobado","CC-2024"),
  budget("26-old","2026",2026,1,4,1,"Reemplazado"),
  budget("26-off","2026",2026,1,4,2,"Aprobado"),
  budget("26-draft","2026",2026,1,4,3,"Borrador"),
  budget("27a","2027-1S A",2027,1,2,1,"Aprobado"),
  budget("27b","2027-1S B",2027,1,2,1,"Aprobado",null),
];
describe("primera etapa: programa, ejercicio e identidad",()=>{
  it("incluye dos aperturas del mismo semestre y continuidad 2026; oficial no se oculta por borrador",()=>{
    const w=exerciseConsolidation(records,parameters,2027,"WORK",program.id);
    const o=exerciseConsolidation(records,parameters,2027,"APPROVED",program.id);
    expect(w.rows.map(r=>r.budgetId)).toEqual(["26-draft","27a","27b"]);
    expect(o.rows.map(r=>r.budgetId)).toEqual(["26-off","27a","27b"]);
    expect(exerciseConsolidation(records,parameters,2024,"APPROVED",program.id).rows.map(r=>r.budgetId)).toEqual(["24a","24b"]);
    expect(buildConsolidationGroups(records,parameters).find(g=>g.id==="institutional-approved")?.budgetCount).toBe(5);
  });
  it("cuadra pantalla, hojas Excel, centros e identifica centro no respaldado",()=>{
    const o=exerciseConsolidation(records,parameters,2027,"APPROVED",program.id);
    expect(o.rows.find(r=>r.budgetId==="27b")?.center).toBe(PENDING_COST_CENTER);
    expect(o.centers.reduce((sum,r)=>sum+r.expenses,0)).toBe(o.totals.expenses);
    const sheets=exerciseWorkbookSheets(o);
    expect(sheets[0].rows.at(-1)).toEqual([o.totals.income,o.totals.expenses,o.totals.net]);
    expect(sheets[1].rows.slice(1).reduce((sum,r)=>sum+Number(r[10]),0)).toBe(o.totals.income);
    expect(sheets[1].rows.slice(1).reduce((sum,r)=>sum+Number(r[11]),0)).toBe(o.totals.expenses);
    expect(sheets[1].rows.slice(1).reduce((sum,r)=>sum+Number(r[12]),0)).toBe(o.totals.net);
    expect(new TextDecoder().decode(createExerciseWorkbook(o))).toContain('name="Cohortes"');
    const pending=exerciseConsolidation(records,parameters,2027,"APPROVED",program.id,PENDING_COST_CENTER);
    expect(pending.rows.map(r=>r.budgetId)).toEqual(["27b"]);
  });
  it("piloto de prorrateo comparte identidad y no modifica los presupuestos",()=>{
    const before=JSON.stringify(records);
    const p=programProrationInputs(records,parameters,program.id,"APPROVED");
    expect(p.budgets.map(b=>b.id)).toEqual(["24a","24b","26-off","27a","27b"]);
    expect(JSON.stringify(records)).toBe(before);
  });
  it("la coincidencia de semestre advierte, no equivale a identidad",()=>{
    const w=records.map(b=>({...b,programId:b.program.id}));
    expect(hasExistingImportCohort(w,{programId:program.id,startYear:2027,startSemester:1})).toBe(true);
    expect(selectCohorts(w,"APPROVED").selected.filter(b=>b.startYear===2027)).toHaveLength(2);
    const old=w.filter(b=>b.startYear===2027).map(b=>({...b,cohortId:undefined,legacyCohortIdentity:true}));
    expect(selectCohorts(old,"APPROVED").selected).toHaveLength(2);
    expect(exerciseConsolidation(old,parameters,2027,"APPROVED",program.id).ambiguous).toHaveLength(2);
  });
  it("partida posterior al horizonte se advierte sin sumar como gasto ejecutado",()=>{
    const b={...records[0],manualItems:[{id:"post",name:"Obligación",description:"Ficticio",category:"Equipamiento" as const,year:2027,semester:1 as const,amount:999999,costType:"Único de esta versión" as const,periodicity:"Único" as const}]};
    const o=exerciseConsolidation([b],parameters,2027,"APPROVED",program.id);
    expect(o.rows).toHaveLength(0);expect(o.totals.expenses).toBe(0);expect(o.obligations[0].amount).toBe(999999);
  });
});
