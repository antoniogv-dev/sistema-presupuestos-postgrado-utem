import { describe, expect, it } from "vitest";
import { allocateSharedCosts, equalShares, selectCohorts, type ProrationCohort, type ProrationSource, type SharedExpense } from "@/lib/calculations/explicit-proration";
import { availableWorkflowActions } from "@/lib/workflow/budget-workflow";
const cohorts:ProrationCohort[]=[2024,2025,2026,2027].map((y,i)=>({id:"c"+y,programId:"pilot",activePeriods:["2027-1S","2027-2S"],flows:[{year:2027,income:2000000,expenses:i===0?1100000:100000}]}));
const sources:ProrationSource[]=[{id:"s1",cohortId:"c2024",period:"2027",amount:1000000,label:"Gasto A"}];
const expense:SharedExpense={id:"g-1",label:"Gasto A",period:"2027",amount:1000000,sourceIds:["s1"],participantIds:cohorts.map(c=>c.id)};
describe("prorrateo explícito, datos ficticios",()=>{
  it("reparte un millón en cuatro y conserva gastos exclusivos",()=>{
    const r=allocateSharedCosts(cohorts,sources,[expense]);
    expect(r.rows.map(x=>x.allocated)).toEqual([250000,250000,250000,250000]);
    expect(r.consolidated[0].expenses).toBe(1400000);
    expect(r.consolidated[0].expenses).toBe(r.rows.reduce((s,x)=>s+x.expenses,0));
  });
  it("sólo distribuye entre dos beneficiarios",()=>{
    const r=allocateSharedCosts(cohorts,sources,[{...expense,participantIds:["c2025","c2027"]}]);
    expect(r.rows.map(x=>x.allocated)).toEqual([0,500000,0,500000]);
    expect(r.consolidated[0].expenses).toBe(1400000);
  });
  it("reparte residuo estable en pesos enteros",()=>{
    expect(equalShares(1000003,["c2027","c2026","c2025","c2024"]).map(s=>s.amount)).toEqual([250001,250001,250001,250000]);
    expect(equalShares(1000003,["c2024","c2025","c2026","c2027"]).reduce((s,x)=>s+x.amount,0)).toBe(1000003);
  });
  it("conserva costos originales sin un plan explícito",()=>expect(allocateSharedCosts(cohorts,sources,[]).rows.map(r=>r.expenses)).toEqual([1100000,100000,100000,100000]));
  it("rechaza doble origen y beneficiarios fuera del período",()=>{
    expect(()=>allocateSharedCosts(cohorts,sources,[expense,{...expense,id:"g-2"}])).toThrow();
    expect(()=>allocateSharedCosts(cohorts,sources,[{...expense,participantIds:["missing"]}])).toThrow();
    expect(()=>allocateSharedCosts(cohorts,sources,[{...expense,period:"2028"}])).toThrow();
  });
  it("no mezcla revisiones ni borradores con aprobados",()=>{
    const records=[{id:"a",cohortId:"A",cohortRevision:1,programId:"pilot",startYear:2027,startSemester:1,status:"Aprobado",version:1,updatedAt:"2026-01-01"},{id:"b",cohortId:"A",cohortRevision:2,programId:"pilot",startYear:2027,startSemester:1,status:"Borrador",version:2,updatedAt:"2026-02-01"},{id:"c",programId:"pilot",startYear:2026,startSemester:1,status:"Reemplazado",version:3,updatedAt:"2026-03-01"}];
    expect(selectCohorts(records,"WORK").selected.map(x=>x.id)).toEqual(["b"]);
    expect(selectCohorts(records,"APPROVED").selected.map(x=>x.id)).toEqual(["a"]);
  });
  it("Gestor no puede dar visto bueno ni aprobar",()=>{
    expect(availableWorkflowActions("VISTO_BUENO","GESTOR")).toEqual([]);
    expect(availableWorkflowActions("APROBACION","GESTOR")).toEqual([]);
  });
});
