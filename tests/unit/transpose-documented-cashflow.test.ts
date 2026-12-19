import { describe,expect,it } from "vitest";
import { canAddMemoDetail, parseMemoSnapshot } from "../../lib/finance/approved-memo-ledger";
import { documentedProgramRows, documentedYear } from "../../lib/finance/documented-program-balance";
import { documentedCashflowMatrix } from "../../lib/finance/documented-cashflow";

const flow = {period:"2027",incomeAsPrinted:120,expensesAsPrinted:100,netAsPrinted:20,openingBalance:10,carryBasis:"INCLUIDO"};
const make = (flows:unknown[],startYear=2026) => parseMemoSnapshot({
  programCode:"TEST",programName:"Programa de prueba",startYear,startSemester:1,academicVersion:String(startYear-2025),
  memoReference:"1/2026",memoDate:"2026-03-01",sourceFile:"memo.pdf",sourceHash:"a".repeat(64),initialStudents:1,
  notes:"",flows,
});
const stored = (snapshot:ReturnType<typeof make>)=>({snapshot,programName:snapshot.programName,costCenter:null});
const has = (flows:ReturnType<typeof documentedCashflowMatrix>,id:string)=>flows.flatMap(group=>group.rows).find(row=>row.id===id);

describe("flujo transpuesto con respaldos",()=>{
  it("distingue monto cero de ausencia y consolida sólo partidas completas",()=>{
    const entries=[stored(make([{...flow,lineItems:{grossTuition:60,badDebt:20,software:0}}])),
      stored(make([{...flow,lineItems:{grossTuition:40,badDebt:10}}],2027))];
    const year=documentedYear(documentedProgramRows(entries,"MAGISTER_PROFESIONAL"),2027)!;
    const matrix=documentedCashflowMatrix(year,"MAGISTER_PROFESIONAL");
    expect(has(matrix,"grossTuition")).toMatchObject({consolidated:100});
    expect(has(matrix,"badDebt")).toMatchObject({consolidated:-30});
    expect(has(matrix,"software")).toMatchObject({cells:[{amount:0},{amount:null}],consolidated:null});
    expect(has(matrix,"totalExpenses")).toMatchObject({consolidated:-200});
    expect(has(matrix,"startingCarryover")).toMatchObject({consolidated:20});
  });
  it("distingue compromiso académico y honorarios externos sin arrastrar",()=>{
    const entries=[stored(make([{...flow,lineItems:{academicCommitment:40,externalTeachingHonoraria:50}}]))];
    const year=documentedYear(documentedProgramRows(entries,"DOCTORADO"),2027)!;
    const matrix=documentedCashflowMatrix(year,"DOCTORADO");
    expect(has(matrix,"startingCarryover")).toBeUndefined();
    expect(has(matrix,"academicCommitment")).toMatchObject({consolidated:-40});
    expect(has(matrix,"externalTeachingHonoraria")).toMatchObject({consolidated:-50});
    expect(has(matrix,"accumulatedFlow")).toBeUndefined();
    expect(has(matrix,"netFlow")).toMatchObject({consolidated:10});
  });
  it("la carga de un nuevo desglose no cambia un dato ni un total publicado",()=>{
    const prior=make([{...flow,lineItems:{grossTuition:100}}]);
    expect(canAddMemoDetail(prior,make([{...flow,lineItems:{grossTuition:100,software:30}}]))).toBe(true);
    expect(canAddMemoDetail(prior,make([{...flow,lineItems:{grossTuition:99,software:30}}]))).toBe(false);
    expect(canAddMemoDetail(prior,make([{...flow,netAsPrinted:19,lineItems:{grossTuition:100,software:30}}]))).toBe(false);
    expect(()=>make([{...flow,lineItems:{totalExpenses:88}}])).toThrow("Partida de flujo no admitida");
  });
});
