export type ProrationScope = "WORK" | "APPROVED";
export interface CohortIdentity {
  id: string; programId: string; startYear: number; startSemester: number; status: string;
  version: number; cohortId?: string; cohortRevision?: number; legacyCohortIdentity?: boolean; updatedAt?: string; createdAt?: string; deletedAt?: string;
}
export interface ProrationCohort { id: string; programId: string; activePeriods: string[]; flows: {year:number; income:number; expenses:number}[]; }
export interface ProrationSource { id:string; cohortId:string; period:string; amount:number; label:string; }
export interface SharedExpense { id:string; label:string; period:string; amount:number; participantIds:string[]; sourceIds:string[]; }
export interface ProrationRow { cohortId:string; year:number; income:number; originalExpenses:number; removed:number; allocated:number; expenses:number; net:number; }
export interface ProrationDetail { id:string; label:string; period:string; amount:number; sourceIds:string[]; allocations:{cohortId:string; removed:number; allocated:number; beneficiary:boolean}[]; }
export function selectCohorts<T extends CohortIdentity>(cohorts:T[], scope:ProrationScope | "ACTIVE") {
  const eligible = cohorts.filter(c => !c.deletedAt && c.status !== "Reemplazado" && (scope === "APPROVED" ? c.status === "Aprobado" : (scope === "ACTIVE" ? ["Observado", "En revisión", "Aprobado"] : ["Borrador", "Observado", "En revisión", "Aprobado"]).includes(c.status)));
  const byIdentity = new Map<string,T>();
  const excluded:T[] = [];
  const ordered = eligible.slice().sort((a,b) => (b.cohortRevision ?? 1)-(a.cohortRevision ?? 1) || b.version-a.version || (b.updatedAt ?? b.createdAt ?? "").localeCompare(a.updatedAt ?? a.createdAt ?? "") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const c of ordered) {
    const key = JSON.stringify([c.programId,c.cohortId || c.id]);
    if (byIdentity.has(key)) excluded.push(c);
    else byIdentity.set(key,c);
  }
  return {selected:[...byIdentity.values()].sort((a,b)=>a.startYear-b.startYear||a.startSemester-b.startSemester||(a.id<b.id?-1:a.id>b.id?1:0)),excluded};
}
export function equalShares(amount:number, participantIds:string[]) {
  if (!Number.isSafeInteger(amount)||amount<0) throw new Error("El monto compartido debe ser un entero no negativo en pesos.");
  const ids = [...new Set(participantIds)].sort();
  if (!ids.length||ids.length!==participantIds.length||ids.some(id=>!id)) throw new Error("Seleccione cohortes beneficiarias distintas.");
  const base=Math.floor(amount/ids.length), remainder=amount%ids.length;
  return ids.map((cohortId,index)=>({cohortId,amount:base+(index<remainder?1:0)}));
}
export function allocateSharedCosts(cohorts:ProrationCohort[], sources:ProrationSource[], expenses:SharedExpense[]) {
  const cohortMap = new Map(cohorts.map(c=>[c.id,c]));
  if (cohortMap.size!==cohorts.length) throw new Error("Cohortes duplicadas.");
  if (new Set(cohorts.map(c=>c.programId)).size>1) throw new Error("No mezcle programas en un plan.");
  const rows:ProrationRow[]=cohorts.flatMap(c=>c.flows.map(f=>{
    if (!Number.isSafeInteger(f.income)||!Number.isSafeInteger(f.expenses)||f.expenses<0) throw new Error("El flujo original debe estar expresado en pesos enteros.");
    return {cohortId:c.id,year:f.year,income:f.income,originalExpenses:f.expenses,removed:0,allocated:0,expenses:f.expenses,net:f.income-f.expenses};
  }));
  const rowMap=new Map(rows.map(r=>[JSON.stringify([r.cohortId,r.year]),r]));
  if(rowMap.size!==rows.length) throw new Error("Flujos duplicados por cohorte y año.");
  const sourceMap=new Map(sources.map(s=>[s.id,s]));
  if(sourceMap.size!==sources.length) throw new Error("Partidas de origen duplicadas.");
  const consumed=new Set<string>(),keys=new Set<string>(),details:ProrationDetail[]=[];
  for(const e of expenses){
    const key=JSON.stringify([e.id,e.period]);
    if(!e.id.trim()||!e.label.trim()||keys.has(key)) throw new Error("Identificador de gasto y período repetido o vacío.");
    keys.add(key);
    if(!/^\d{4}(-[12]S)?$/.test(e.period)) throw new Error("Período inválido.");
    const year=Number(e.period.slice(0,4));
    const belongs=(id:string)=>{
      const c=cohortMap.get(id);
      return !!c && c.activePeriods.some(p=>p===e.period||(!e.period.includes("-")&&p.startsWith(e.period+"-"))) && rowMap.has(JSON.stringify([id,year]));
    };
    const shares=equalShares(e.amount,e.participantIds);
    if(shares.some(s=>!belongs(s.cohortId)))throw new Error("Una cohorte beneficiaria no está activa en el período.");
    if(!e.sourceIds.length)throw new Error("Vincule al menos una partida de origen para evitar duplicar el gasto.");
    const removedByCohort=new Map<string,number>();
    for(const id of e.sourceIds){
      const source=sourceMap.get(id);
      if(!source||source.period!==e.period||!belongs(source.cohortId))throw new Error("Partida de origen inexistente o de otro período.");
      if(consumed.has(id))throw new Error("Una partida de origen no puede asignarse a dos gastos.");
      if(!Number.isSafeInteger(source.amount)||source.amount<0)throw new Error("Monto de origen inválido.");
      consumed.add(id);
      const row=rowMap.get(JSON.stringify([source.cohortId,year]))!;
      row.removed+=source.amount;
      if(row.removed>row.originalExpenses)throw new Error("Las partidas retiradas superan los gastos originales.");
      removedByCohort.set(source.cohortId,(removedByCohort.get(source.cohortId)??0)+source.amount);
    }
    for(const share of shares)rowMap.get(JSON.stringify([share.cohortId,year]))!.allocated+=share.amount;
    const allocations=cohorts.filter(c=>belongs(c.id)).map(c=>({cohortId:c.id,removed:removedByCohort.get(c.id)??0,allocated:shares.find(s=>s.cohortId===c.id)?.amount??0,beneficiary:e.participantIds.includes(c.id)}));
    details.push({id:e.id,label:e.label,period:e.period,amount:e.amount,sourceIds:[...e.sourceIds],allocations});
  }
  for(const r of rows){r.expenses=r.originalExpenses-r.removed+r.allocated;r.net=r.income-r.expenses;if(!Number.isSafeInteger(r.expenses)||!Number.isSafeInteger(r.net))throw new Error("Monto fuera del rango entero seguro.");}
  const years=[...new Set(rows.map(r=>r.year))].sort((a,b)=>a-b);
  const consolidated=years.map(year=>rows.filter(r=>r.year===year).reduce((a,r)=>({year,income:a.income+r.income,originalExpenses:a.originalExpenses+r.originalExpenses,removed:a.removed+r.removed,allocated:a.allocated+r.allocated,expenses:a.expenses+r.expenses,net:a.net+r.net}),{year,income:0,originalExpenses:0,removed:0,allocated:0,expenses:0,net:0}));
  return {rows,consolidated,details};
}
