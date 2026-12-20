import { describe, expect, it } from "vitest";
import { proposeStaffAllocation } from "@/lib/finance/documented-staff-adjustment";

describe("Ajuste documental de gastos compartidos",()=>{
  const original = [{id:"V1",terms:[1,2] as (1|2)[],original:2100000},{id:"V2",terms:[2] as (1|2)[],original:525000}];
  it("reparte por coincidencia semestral profesional y no suma el costo anterior",()=>{
    const rows=proposeStaffAllocation("semester",original,[1050000,1050000]);
    expect(rows.map(r=>r.byPeriod)).toEqual([[1050000,525000],[0,525000]]);
    expect(rows.reduce((s,r)=>s+r.proposed,0)).toBe(2100000);
    expect(rows[0].delta).toBe(-525000);
  });
  it("reparte parejo los costos académicos y conserva los pesos",()=>{
    const rows=proposeStaffAllocation("annual",original,[4152675]);
    expect(rows.map(r=>r.proposed)).toEqual([2076338,2076337]);
  });
  it("detiene ajustes sin montos documentados, sin semestre confirmado o sin participantes",()=>{
    expect(()=>proposeStaffAllocation("annual",[{...original[0],original:null}],[1])).toThrow("Falta cotejar");
    expect(()=>proposeStaffAllocation("semester",[{...original[0],terms:[]}],[1,0])).toThrow("Confirme");
    expect(()=>proposeStaffAllocation("semester",[{...original[0],terms:[1]}],[1,1])).toThrow("sin cohortes");
    expect(proposeStaffAllocation("semester",[{...original[0],terms:[1]}],[1,0])[0].proposed).toBe(1);
  });
});
