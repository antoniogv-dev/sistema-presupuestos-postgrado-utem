"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";
import { formatCLP } from "@/lib/calculations/currency";
import { exerciseConsolidation, exerciseYears, PENDING_COST_CENTER, type ExerciseScope } from "@/lib/calculations/consolidation";
import { createExerciseWorkbook } from "@/lib/export/exercise-xlsx";
import type { CohortBudget, InstitutionalParameters } from "@/lib/calculations/types";

const centerName=(value:string)=>value===PENDING_COST_CENTER?"Pendiente de respaldo":value;
export function ProgramExercise({budgets,parameters,programId="",programName,canImport,onImport,initialScope="WORK"}:{budgets:CohortBudget[];parameters:InstitutionalParameters;programId?:string;programName?:string;canImport?:boolean;onImport?:()=>void;initialScope?:ExerciseScope}){
  const [year,setYear]=useState(2027);
  const [scope,setScope]=useState<ExerciseScope>(initialScope);
  const [center,setCenter]=useState("");
  const [history,setHistory]=useState(false);
  const [message,setMessage]=useState("");
  const preferenceKey=`utem:ejercicio:${programId||"institucional"}:${initialScope}`;
  useEffect(()=>{
    try{
      const raw=sessionStorage.getItem(preferenceKey);
      if(!raw)return;
      const saved=JSON.parse(raw);
      if(Number.isInteger(saved.year)&&saved.year>=2000&&saved.year<=2100)setYear(saved.year);
      if(saved.scope==="WORK"||saved.scope==="APPROVED")setScope(saved.scope);
      if(typeof saved.center==="string")setCenter(saved.center);
    }catch{/* Invalid or unavailable storage: keep defaults. */}
  },[preferenceKey]);
  function updatePreferences(nextYear:number,nextScope:ExerciseScope,nextCenter:string){
    setYear(nextYear);setScope(nextScope);setCenter(nextCenter);
    try{sessionStorage.setItem(preferenceKey,JSON.stringify({year:nextYear,scope:nextScope,center:nextCenter}));}catch{/* Storage may be disabled. */}
  }
  const programBudgets=useMemo(()=>budgets.filter(b=>!programId||b.program.id===programId),[budgets,programId]);
  const years=useMemo(()=>[...new Set([2027,year,...exerciseYears(programBudgets,parameters)])].sort((a,b)=>b-a),[programBudgets,parameters,year]);
  const base=useMemo(()=>exerciseConsolidation(programBudgets,parameters,year,scope,programId),[programBudgets,parameters,year,scope,programId]);
  // Retain the selected center even if this exercise has no matching movements.
  const effectiveCenter=center;
  const view=useMemo(()=>effectiveCenter?exerciseConsolidation(programBudgets,parameters,year,scope,programId,effectiveCenter):base,[base,programBudgets,parameters,year,scope,programId,effectiveCenter]);
  function exportXlsx(){
    try{
      const bytes=createExerciseWorkbook(view);
      const url=URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
      const a=document.createElement("a");a.href=url;a.download=`ejercicio-${year}-${scope.toLowerCase()}-${programId||"institucional"}.xlsx`;
      document.body.appendChild(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1500);
      setMessage("Excel generado con los mismos registros y filtros visibles.");
    }catch(e){setMessage(e instanceof Error?e.message:"No fue posible exportar.");}
  }
  return <section className="panel" aria-label="Ejercicio presupuestario">
    <div className="panel-title"><div><h2>{programName||"Ejercicio por centro de costo"}</h2><p>Movimientos imputables al ejercicio, independientemente del inicio de la cohorte.</p></div>{canImport&&onImport&&<button className="button primary" type="button" onClick={onImport}>Cargar presupuesto</button>}</div>
    <div className="form-grid cols-3">
      <label>Ejercicio presupuestario<select value={year} onChange={e=>updatePreferences(Number(e.target.value),scope,center)}>{years.map(y=><option key={y} value={y}>{y}</option>)}</select></label>
      <label>Alcance<select value={scope} onChange={e=>updatePreferences(year,e.target.value as ExerciseScope,center)}><option value="WORK">Trabajo (incluye borradores)</option><option value="APPROVED">Oficial (sólo aprobados)</option></select></label>
      <label>Centro de costo del ejercicio<select value={effectiveCenter} onChange={e=>updatePreferences(year,scope,e.target.value)}><option value="">Todos los centros y pendientes</option>{center&&!base.centers.some(c=>c.code===center)&&<option value={center}>{centerName(center)} (sin movimientos)</option>}{base.centers.map(c=><option key={c.code} value={c.code}>{centerName(c.code)}</option>)}</select></label>
    </div>
    <div className="summary-grid"><div><span>Cohortes con movimientos</span><strong>{view.rows.length}</strong></div><div><span>Ingresos</span><strong>{formatCLP(view.totals.income)}</strong></div><div><span>Gastos</span><strong>{formatCLP(view.totals.expenses)}</strong></div><div><span>Resultado</span><strong>{formatCLP(view.totals.net)}</strong></div></div>
    <p className="muted">Montos originales por cohorte, en pesos enteros; no representan pagos ejecutados. No se aplica un nuevo prorrateo. El consolidado institucional histórico conserva su normalización.</p>
    {view.ambiguous.length>0&&<div className="notice warning"><strong>Identidades históricas por verificar</strong><p>Se conservan los registros independientes. No se presume que las aperturas coincidentes sean revisiones; compruebe los siguientes registros antes de utilizar los totales como definitivos.</p><ul>{view.ambiguous.map(b=><li key={b.id}>{b.cohortName} · {b.startYear}-{b.startSemester}S · {b.id}</li>)}</ul></div>}
    <div className="workspace-actions"><button type="button" className="button secondary" onClick={exportXlsx}>Descargar Excel del ejercicio</button><button type="button" className="button secondary" aria-expanded={history} onClick={()=>setHistory(v=>!v)}>{history?"Ocultar histórico":"Histórico y revisiones"}</button></div>
    {message&&<p role="status">{message}</p>}
    <div className="table-wrap"><table className="data-table"><thead><tr><th>Cohorte</th><th>Inicio</th><th>Versión académica</th><th>Revisión / edición</th><th>Estado</th><th>Centro histórico</th><th>Ingresos</th><th>Gastos</th><th>Resultado</th></tr></thead><tbody>
      {view.rows.map(r=><tr key={r.budgetId}><th><Link href={`/presupuestos?budget=${encodeURIComponent(r.budgetId)}`}>{r.programCode} · {r.cohort}</Link></th><td>{r.start}</td><td>{r.academicVersion}</td><td>R{r.revision} / E{r.editVersion}</td><td><StatusBadge status={r.status}/></td><td>{centerName(r.center)}<small>{r.evidence}</small></td><td className="numeric">{formatCLP(r.income)}</td><td className="numeric">{formatCLP(r.expenses)}</td><td className="numeric">{formatCLP(r.net)}</td></tr>)}
      {!view.rows.length&&<tr><td colSpan={9}>Sin movimientos para el ejercicio y alcance seleccionados.</td></tr>}
      </tbody><tfoot><tr><th colSpan={6}>Total del ejercicio</th><td className="numeric">{formatCLP(view.totals.income)}</td><td className="numeric">{formatCLP(view.totals.expenses)}</td><td className="numeric">{formatCLP(view.totals.net)}</td></tr></tfoot></table></div>
    <h3>Consolidado por centro de costo respaldado</h3><div className="table-wrap"><table className="data-table"><thead><tr><th>Centro</th><th>Ingresos</th><th>Gastos</th><th>Resultado</th></tr></thead><tbody>{view.centers.map(c=><tr key={c.code}><th>{centerName(c.code)}</th><td className="numeric">{formatCLP(c.income)}</td><td className="numeric">{formatCLP(c.expenses)}</td><td className="numeric">{formatCLP(c.net)}</td></tr>)}</tbody></table></div>
    {view.obligations.length>0&&<div className="notice warning"><strong>Partidas fechadas fuera del flujo</strong><p>Se muestran aparte, sin incorporarlas al total ni identificarlas como pagadas.</p><ul>{view.obligations.map((o,i)=><li key={o.budgetId+i}>{o.cohort} · {o.kind}: {o.label} · {formatCLP(o.amount)}</li>)}</ul></div>}
    {history&&<div><h3>Histórico de cohortes y revisiones</h3><p>Incluye revisiones anteriores, borradores y aprobados; este listado no se suma.</p><div className="table-wrap"><table className="data-table"><thead><tr><th>Cohorte</th><th>Identidad</th><th>Inicio</th><th>Versión académica</th><th>Revisión / edición</th><th>Estado</th></tr></thead><tbody>{programBudgets.filter(b=>!b.deletedAt).sort((a,b)=>a.startYear-b.startYear||a.startSemester-b.startSemester||(b.cohortRevision??1)-(a.cohortRevision??1)).map(b=><tr key={b.id}><th><Link href={`/presupuestos?budget=${encodeURIComponent(b.id)}`}>{b.cohortName}</Link></th><td>{b.cohortId??b.id}</td><td>{b.startYear}-{b.startSemester}S</td><td>{b.programVersionLabel}</td><td>R{b.cohortRevision??1} / E{b.version}</td><td><StatusBadge status={b.status}/></td></tr>)}</tbody></table></div></div>}
  </section>;
}
