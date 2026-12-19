import { describe, expect, it } from "vitest";
import { canAddMemoDetail, parseMemoSnapshot } from "../../lib/finance/approved-memo-ledger";
import { documentedProgramRows, documentedYear } from "../../lib/finance/documented-program-balance";
const base = {
  programCode:"TEST", programName:"Programa de prueba", startYear:2026, startSemester:1,
  academicVersion:"1", memoReference:"1/2026", memoDate:"2026-02-01", sourceFile:"test.pdf",
  sourceHash:"a".repeat(64),initialStudents:1,notes:"",
  flows:[{period:"2027",incomeAsPrinted:130,expensesAsPrinted:120,netAsPrinted:11,openingBalance:20,carryBasis:"INCLUIDO"}],
};
const item = { amount: 8,shared:true,note:"Cotejo en dos cohortes" };
const detail = { central:12,faculty:6,staff:{direction:item,assistance:{amount:null,shared:false,note:"No individualizado"},tutoring:item} };
const parse = (extra = {}, flow = {}) => parseMemoSnapshot({...base,...extra,flows:[{...base.flows[0],...flow}]});
const pair = (s: ReturnType<typeof parse>) => ({snapshot:s,programName:s.programName,costCenter:null});
describe("Consolidado de memos",()=>{
  it("suma cohortes de distintos ingresos, separa saldo anterior y preserva redondeo",()=>{
    const values=[pair(parse({}, {detail})),pair(parse({startYear:2027,academicVersion:"2"}, {detail,openingBalance:0}))];
    const annual=documentedYear(documentedProgramRows(values,"MAGISTER_PROFESIONAL"),2027);
    expect(annual).toMatchObject({income:240,expenses:240,overhead:36,costs:204,cash:22,net:2,includedCarry:20,rounding:2});
    expect(annual?.cohortRows).toHaveLength(2);
  });
  it("no inventa overhead ni resultado si falta la base del arrastre",()=>{
    const annual=documentedYear(documentedProgramRows([pair(parse({}, {openingBalance:null,carryBasis:"NO_INFORMADO"}))],"MAGISTER_PROFESIONAL"),2027);
    expect(annual).toMatchObject({expenses:120,cash:11,overhead:null,costs:null,net:null});
  });
  it.each(["DOCTORADO","MAGISTER_ACADEMICO"] as const)("calcula %s sin arrastre aunque el memo no lo informe",type=>{
    const rows=documentedProgramRows([pair(parse({}, {openingBalance:null,carryBasis:"NO_INFORMADO"}))],type);
    expect(documentedYear(rows,2027)).toMatchObject({income:130,expenses:120,net:11,includedCarry:0});
  });
  it("excluye el saldo informado en un memo académico sin modificar las cifras impresas",()=>{
    const rows=documentedProgramRows([pair(parse())],"DOCTORADO");
    expect(rows[0]).toMatchObject({academicCarryRemoved:20,flow:{incomeAsPrinted:130,netAsPrinted:11}});
    expect(documentedYear(rows,2027)).toMatchObject({income:110,net:-9,includedCarry:0});
  });
  it("sólo permite agregar detalle faltante, no alterar totales ni reemplazar evidencia",()=>{
    const prior=parse(), enriched=parse({}, {detail});
    expect(canAddMemoDetail(prior,enriched)).toBe(true);
    expect(canAddMemoDetail(prior,parse({}, {detail,netAsPrinted:10}))).toBe(false);
    expect(canAddMemoDetail(enriched,parse({}, {detail:{...detail,central:13}}))).toBe(false);
    expect(canAddMemoDetail(enriched,prior)).toBe(false);
  });
});
