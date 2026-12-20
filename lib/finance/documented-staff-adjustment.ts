import { equalShares } from "../calculations/explicit-proration";

export type Term = 1 | 2;
type Cohort = { id: string; terms: Term[]; original: number | null };
export function proposeStaffAllocation(
  rule: "annual" | "semester",
  cohorts: Cohort[],
  bases: number[],
) {
  if (!cohorts.length || new Set(cohorts.map(c=>c.id)).size !== cohorts.length) throw new Error("Revise las cohortes incluidas.");
  if (bases.length !== (rule === "annual" ? 1 : 2) || bases.some(v=>!Number.isSafeInteger(v)||v<0||v>100_000_000_000)) throw new Error("Ingrese un monto válido en pesos para cada período.");
  if (cohorts.some(c=>c.original===null || !Number.isSafeInteger(c.original) || c.original<0)) throw new Error("Falta cotejar esta partida en uno o más memos. Un monto desconocido no equivale a cero.");
  if (rule==="semester" && cohorts.some(c=>!c.terms.length)) throw new Error("Confirme el semestre activo de cada cohorte antes de calcular.");
  const periods = bases.map((base,index)=>{
    const ids=cohorts.filter(c=>rule==="annual"||c.terms.includes((index+1) as Term)).map(c=>c.id);
    if (!ids.length && base!==0) throw new Error("Hay un monto en un semestre sin cohortes beneficiarias.");
    return ids.length ? equalShares(base,ids) : [];
  });
  return cohorts.map(c=>{
    const byPeriod=periods.map(shares=>shares.find(s=>s.cohortId===c.id)?.amount??0);
    const proposed=byPeriod.reduce((a,b)=>a+b,0);
    return {id:c.id,original:c.original!,byPeriod,proposed,delta:proposed-c.original!};
  });
}
