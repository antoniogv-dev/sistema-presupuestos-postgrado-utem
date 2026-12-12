import { describe, expect, it } from "vitest";
import { allocateSharedCosts } from "@/lib/calculations/explicit-proration";
import { createProrationWorkbook, prorationWorkbookSheets } from "@/lib/export/proration-xlsx";

describe("Excel complementario de prorrateo",()=>{
  it("utiliza exactamente las mismas asignaciones y totales de pantalla",()=>{
    const cohorts=[2024,2025,2026,2027].map((year,i)=>({id:String(year),programId:"pilot",activePeriods:["2027-1S"],flows:[{year:2027,income:500000,expenses:i===0?1000000:0}]}));
    const labels=cohorts.map((c,i)=>({id:c.id,cohortName:"Piloto "+c.id,startYear:2024+i,startSemester:1 as const,programVersionLabel:String(i+1),version:1,status:"Borrador" as const}));
    const sources=[{id:"s",cohortId:"2024",period:"2027",label:"Gasto",amount:1000000}];
    const r=allocateSharedCosts(cohorts,sources,[{id:"g",label:"Gasto",period:"2027",amount:1000000,sourceIds:["s"],participantIds:cohorts.map(c=>c.id)}]);
    const sheets=prorationWorkbookSheets(r,labels,sources,"WORK");
    expect(sheets[0].rows[1][5]).toBe(r.consolidated[0].expenses);
    expect(sheets.slice(1,5).map(s=>s.rows[1][5])).toEqual([250000,250000,250000,250000]);
    const individual=prorationWorkbookSheets(r,labels,sources,"WORK","2026");
    expect(individual[0].rows[1][5]).toBe(250000);
    expect(individual.some(s=>s.name==="Cohorte 2024-1S")).toBe(false);
    const xml=new TextDecoder().decode(createProrationWorkbook(r,labels,sources,"WORK"));
    expect(xml).toContain('name="Consolidado"');
    expect(xml).toContain('name="Detalle prorrateo"');
    expect(xml).toContain("<v>250000</v>");
    expect(xml).toContain("<v>1000000</v>");
  });
});
