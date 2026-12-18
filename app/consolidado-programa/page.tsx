"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";
import { ProgramMemoReference } from "@/components/ProgramMemoReference";
import { StatusBadge } from "@/components/StatusBadge";
import { formatCLP } from "@/lib/calculations/currency";
import { programProrationInputs } from "@/lib/calculations/program-proration";
import { allocateSharedCosts, equalShares, type ProrationScope, type SharedExpense } from "@/lib/calculations/explicit-proration";
import { createProrationWorkbook } from "@/lib/export/proration-xlsx";
import type { CohortBudget, InstitutionalParameters } from "@/lib/calculations/types";
import { responseBody, toBudget, type ApiBudgetRecord, type ApiProgram } from "@/lib/mappers/budget-api";

const empty:SharedExpense={id:"",label:"",period:"",amount:0,participantIds:[],sourceIds:[]};
const selected=(values:string[],id:string,checked:boolean)=>checked?[...new Set([...values,id])]:values.filter(v=>v!==id);
const activeIn=(periods:string[],period:string)=>periods.some(p=>p===period||(!period.includes("-")&&p.startsWith(period+"-")));
function saveFile(content:Uint8Array|string,name:string,mime:string){
  const data=typeof content==="string"?content:new Uint8Array(content).buffer;
  const url=URL.createObjectURL(new Blob([data],{type:mime}));
  const anchor=document.createElement("a");anchor.href=url;anchor.download=name;
  document.body.appendChild(anchor);anchor.click();anchor.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),1500);
}
function readPlan(value:unknown):{programId:string;scope:ProrationScope;signature:string;expenses:SharedExpense[]}{
  if(!value||typeof value!=="object")throw new Error("Archivo de plan inválido.");
  const v=value as Record<string,unknown>;
  if(v.format!=="UTEM-prorrateo-v1"||typeof v.programId!=="string"||typeof v.signature!=="string"||(v.scope!=="WORK"&&v.scope!=="APPROVED")||!Array.isArray(v.expenses))throw new Error("Formato de plan incompatible.");
  const expenses=v.expenses.map((raw:unknown)=>{
    if(!raw||typeof raw!=="object")throw new Error("Gasto inválido.");
    const e=raw as Record<string,unknown>;
    if(typeof e.id!=="string"||typeof e.label!=="string"||typeof e.period!=="string"||typeof e.amount!=="number"||!Array.isArray(e.participantIds)||!e.participantIds.every(x=>typeof x==="string")||!Array.isArray(e.sourceIds)||!e.sourceIds.every(x=>typeof x==="string"))throw new Error("Gasto inválido.");
    return {id:e.id,label:e.label,period:e.period,amount:e.amount,participantIds:e.participantIds as string[],sourceIds:e.sourceIds as string[]};
  });
  return {programId:v.programId,scope:v.scope,signature:v.signature,expenses};
}

export default function ProgramProrationPage(){
  const [budgets,setBudgets]=useState<CohortBudget[]>([]);
  const [catalog,setCatalog]=useState<Pick<ApiProgram,"id"|"code"|"name"|"type">[]>([]);
  const [parameters,setParameters]=useState<InstitutionalParameters|null>(null);
  const [programId,setProgramId]=useState("");
  const [scope,setScope]=useState<ProrationScope>("APPROVED");
  const [showSimulation,setShowSimulation]=useState(false);
  const [plans,setPlans]=useState<Record<string,SharedExpense[]>>({});
  const [draft,setDraft]=useState<SharedExpense>(empty);
  const [loading,setLoading]=useState(true);
  const [message,setMessage]=useState("");
  useEffect(()=>{
    let cancelled=false;
    void (async()=>{
      try{
        const [records,p,programRecords]=await Promise.allSettled([
          fetch("/api/budgets",{cache:"no-store"}).then(responseBody<ApiBudgetRecord[]>).then(records=>records.map(toBudget)),
          fetch("/api/parameters",{cache:"no-store"}).then(responseBody<InstitutionalParameters>),
          fetch("/api/programs?includeInactive=1",{cache:"no-store"}).then(responseBody<ApiProgram[]>)
        ]);
        if(cancelled)return;
        const items=records.status==="fulfilled"?records.value:[];
        const catalogItems=programRecords.status==="fulfilled"?programRecords.value.map(({id,code,name,type})=>({id,code,name,type})):[];
        const requested=new URLSearchParams(window.location.search).get("program");
        setCatalog(catalogItems);
        setBudgets(items);
        if(p.status==="fulfilled"&&records.status==="fulfilled")setParameters(p.value);
        if(records.status==="rejected"||p.status==="rejected")setMessage("No fue posible cargar los datos de la simulación.");
        if(programRecords.status==="rejected"&&!items.length) setMessage("No fue posible cargar el catálogo de programas.");
        // El catálogo es independiente de los presupuestos editables; también incluye programas con sólo memos.
        if(requested&&(catalogItems.some(program=>program.id===requested)||items.some(b=>b.program.id===requested)))setProgramId(requested);
      }catch(error){if(!cancelled)setMessage(error instanceof Error?error.message:"No fue posible leer los presupuestos.");}
      finally{if(!cancelled)setLoading(false);}
    })();
    return ()=>{cancelled=true;};
  },[]);
  const programs=useMemo(()=>[...new Map([...budgets.filter(b=>!b.deletedAt&&b.status!=="Reemplazado").map(b=>[b.program.id,b.program] as const),...catalog.map(p=>[p.id,p] as const)]).values()].sort((a,b)=>a.code.localeCompare(b.code,"es")),[budgets,catalog]);
  const input=useMemo(()=>showSimulation&&parameters&&programId?programProrationInputs(budgets,parameters,programId,scope):null,[showSimulation,budgets,parameters,programId,scope]);
  const program=programs.find(p=>p.id===programId);
  const hasApprovedProjection=budgets.some(b=>b.program.id===programId&&!b.deletedAt&&b.status==="Aprobado");
  const key=JSON.stringify([programId,scope]);
  const expenses=plans[key]??[];
  const calculation=useMemo(()=>{
    if(!input)return {result:null,error:""};
    try{return {result:allocateSharedCosts(input.cohorts,input.sources,expenses),error:""};}
    catch(error){return {result:null,error:error instanceof Error?error.message:"No fue posible calcular."};}
  },[input,expenses]);
  const signature=input?JSON.stringify([input.budgets.map(b=>[b.id,b.version,b.updatedAt,b.status]),input.cohorts.map(c=>[c.id,c.activePeriods,c.flows]),input.sources.map(s=>[s.id,s.amount]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))) ]):"";
  const periods=input?[...new Set(input.sources.map(s=>s.period))].sort():[];
  const labels=new Map(input?.budgets.map(b=>[b.id,b.cohortName])??[]);
  const availableCohorts=input?.cohorts.filter(c=>draft.period&&activeIn(c.activePeriods,draft.period))??[];
  const consumed=new Set(expenses.flatMap(e=>e.sourceIds));
  const candidates=input?.sources.filter(s=>s.period===draft.period&&!consumed.has(s.id))??[];
  const removed=candidates.filter(s=>draft.sourceIds.includes(s.id)).reduce((total,s)=>total+s.amount,0);
  let preview:ReturnType<typeof equalShares>=[];
  try{preview=equalShares(draft.amount,draft.participantIds);}catch{/* incomplete form */}
  function changeContext(id:string,nextScope:ProrationScope){setProgramId(id);setScope(nextScope);setDraft(empty);setMessage("");}
  function add(){
    if(!input)return;
    try{
      const expense={...draft,id:draft.id.trim(),label:draft.label.trim()};
      const next=[...expenses,expense];
      allocateSharedCosts(input.cohorts,input.sources,next);
      setPlans(prev=>({...prev,[key]:next}));setDraft(empty);setMessage("Gasto incorporado a la vista de trabajo.");
    }catch(error){setMessage(error instanceof Error?error.message:"No fue posible agregar el gasto.");}
  }
  function exportXlsx(id?:string){
    if(!input||!calculation.result)return;
    try{
      const file=createProrationWorkbook(calculation.result,input.budgets,input.sources,scope,id);
      saveFile(file,`prorrateo-${programs.find(p=>p.id===programId)?.code??"programa"}-${scope.toLowerCase()}${id?"-cohorte":""}.xlsx`,"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    }catch(error){setMessage(error instanceof Error?error.message:"No se pudo exportar.");}
  }
  function exportPlan(){
    if(!input||!calculation.result)return;
    saveFile(JSON.stringify({format:"UTEM-prorrateo-v1",programId,scope,signature,expenses},null,2),"plan-prorrateo.json","application/json");
  }
  async function importPlan(event:ChangeEvent<HTMLInputElement>){
    const file=event.target.files?.[0];event.target.value="";
    if(!file||!input)return;
    try{
      if(file.size>1000000)throw new Error("Archivo de plan demasiado grande.");
      const plan=readPlan(JSON.parse(await file.text()));
      if(plan.programId!==programId||plan.scope!==scope||plan.signature!==signature)throw new Error("El plan corresponde a otro programa, alcance o revisión. Revise las partidas actuales y vuelva a formularlo.");
      allocateSharedCosts(input.cohorts,input.sources,plan.expenses);
      setPlans(prev=>({...prev,[key]:plan.expenses}));setDraft(empty);setMessage("Plan recuperado para las revisiones actuales.");
    }catch(error){setMessage(error instanceof Error?error.message:"No se pudo leer el plan.");}
  }
  return <AppShell>
    <PageHeader eyebrow="Programas" title="Consolidado por programa" description="Consulte el flujo anual de las cohortes con respaldo VRAF, sin mezclarlo con borradores ni simulaciones." actions={<Link className="button secondary" href="/programas">Volver a programas</Link>}/>
    <section className="panel">
      <label>Programa<select aria-label="Programa" value={programId} onChange={e=>changeContext(e.target.value,scope)}><option value="">{loading?"Cargando…":"Seleccione el programa"}</option>{programs.map(p=><option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
      {message&&!program&&<p role="status">{message}</p>}
    </section>
    {program&&<ProgramMemoReference programCode={program.code} programType={program.type} approvedProjectionUrl={hasApprovedProjection?`/consolidado?program=${encodeURIComponent(programId)}`:undefined}/>}
    {program&&<section className="panel">
      <h2>Simulación de gastos compartidos</h2>
      <p>La simulación no cambia los montos ni los estados aprobados. Los borradores sólo aparecen si se selecciona el alcance de trabajo.</p>
      <button type="button" className="button secondary" aria-expanded={showSimulation} onClick={()=>setShowSimulation(value=>!value)}>{showSimulation?"Ocultar simulación":"Abrir simulación de prorrateo"}</button>
      {showSimulation&&<><label>Alcance de la simulación<select value={scope} onChange={e=>changeContext(programId,e.target.value as ProrationScope)}><option value="APPROVED">Sólo presupuestos aprobados</option><option value="WORK">Trabajo · incluye borradores</option></select></label>
        {message&&<p role="status">{message}</p>}</>}
    </section>}
    {input&&<>
      <section className="panel"><h2>Cohortes de la simulación</h2><p>Vista de trabajo con las revisiones elegibles para el alcance seleccionado. En el consolidado con respaldo VRAF no se aplican estos ajustes.</p>
        {input.budgets.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>Cohorte</th><th>Inicio</th><th>Versión académica</th><th>Revisión</th><th>Estado</th><th>Acción</th></tr></thead><tbody>{input.budgets.map(b=><tr key={b.id}><td>{b.cohortName}</td><td>{b.startYear}-{b.startSemester}S</td><td>{b.programVersionLabel}</td><td>R{b.version}</td><td><StatusBadge status={b.status}/></td><td><button className="text-button" type="button" disabled={!calculation.result} onClick={()=>exportXlsx(b.id)}>Excel prorrateado</button></td></tr>)}</tbody></table></div>:<p>No hay presupuestos elegibles.</p>}
        {!!input.excluded.length&&<div className="notice warning"><strong>Revisiones o registros coincidentes excluidos</strong><p>Se ha seleccionado el registro más reciente de cada inicio. Verifique que no correspondan a cohortes distintas con igual fecha de inicio.</p><ul>{input.excluded.map(b=><li key={b.id}>{b.cohortName} · R{b.version} · {b.status}</li>)}</ul></div>}
        <div className="workspace-actions"><Link className="button secondary" href="/importar-exportar">Cargar cohorte como borrador</Link><button className="button secondary" type="button" disabled={!calculation.result||!input.cohorts.length} onClick={()=>exportXlsx()}>Excel de todas las cohortes</button><button className="button secondary" type="button" disabled={!calculation.result} onClick={exportPlan}>Guardar plan JSON</button><label>Recuperar plan JSON<input type="file" accept=".json,application/json" onChange={e=>void importPlan(e)}/></label></div>
      </section>
      {!!input.cohorts.length&&<section className="panel"><h2>Registrar gasto compartido</h2><p>Las partidas de origen se retiran de la vista original antes de asignar el monto base. Seleccione explícitamente los beneficiarios; no se agrupa por nombre ni categoría. Los gastos exclusivos no seleccionados permanecen intactos.</p>
        <div className="form-grid cols-2"><label>Identificador del gasto<input value={draft.id} onChange={e=>setDraft({...draft,id:e.target.value})} placeholder="Ej. CONVENIO-01"/></label><label>Descripción<input value={draft.label} onChange={e=>setDraft({...draft,label:e.target.value})}/></label><label>Período presupuestario<select value={draft.period} onChange={e=>setDraft({...draft,period:e.target.value,participantIds:[],sourceIds:[]})}><option value="">Seleccione</option>{periods.map(p=><option key={p}>{p}</option>)}</select></label><label>Monto base del gasto (CLP)<input type="number" min="0" step="1" value={draft.amount} onChange={e=>setDraft({...draft,amount:Number(e.target.value)})}/></label></div>
        <fieldset className="proration-fieldset"><legend>Cohortes beneficiarias</legend>{availableCohorts.length?availableCohorts.map(c=><label key={c.id}><input type="checkbox" checked={draft.participantIds.includes(c.id)} onChange={e=>setDraft({...draft,participantIds:selected(draft.participantIds,c.id,e.target.checked)})}/>{labels.get(c.id)}{preview.some(p=>p.cohortId===c.id)?` · ${formatCLP(preview.find(p=>p.cohortId===c.id)?.amount??0)}`:""}</label>):<p>Seleccione un período.</p>}</fieldset>
        <fieldset className="proration-fieldset"><legend>Partidas originales que corresponden al mismo gasto</legend>{candidates.length?candidates.map(s=><label key={s.id}><input type="checkbox" checked={draft.sourceIds.includes(s.id)} onChange={e=>setDraft({...draft,sourceIds:selected(draft.sourceIds,s.id,e.target.checked)})}/>{labels.get(s.cohortId)} · {s.label} · {formatCLP(s.amount)}</label>):<p>No hay partidas disponibles para el período.</p>}</fieldset>
        <p>Montos originales que se retirarán: <strong>{formatCLP(removed)}</strong> · Monto base a distribuir: <strong>{formatCLP(draft.amount)}</strong></p>
        <button className="button primary" type="button" disabled={!draft.id.trim()||!draft.label.trim()||!draft.period||!draft.sourceIds.length||!draft.participantIds.length||!Number.isSafeInteger(draft.amount)||draft.amount<0} onClick={add}>Incorporar gasto al plan</button>
      </section>}
      {calculation.error&&<div className="notice warning" role="alert"><p>{calculation.error}</p></div>}
      {calculation.result&&<>
        <section className="panel"><h2>Consolidado de la simulación</h2><div className="table-wrap"><table className="data-table"><thead><tr><th>Año</th><th>Ingresos</th><th>Costos originales</th><th>Costos originales sustituidos</th><th>Cuota de gastos compartidos</th><th>Costos ajustados</th><th>Resultado</th></tr></thead><tbody>{calculation.result.consolidated.map(r=><tr key={r.year}><th>{r.year}</th>{[r.income,r.originalExpenses,r.removed,r.allocated,r.expenses,r.net].map((v,i)=><td key={i} className="numeric">{formatCLP(v)}</td>)}</tr>)}</tbody></table></div></section>
        <section className="panel"><h2>Detalle anual de la simulación por cohorte</h2><div className="table-wrap"><table className="data-table"><thead><tr><th>Cohorte</th><th>Año</th><th>Ingresos</th><th>Costos originales</th><th>Costos originales sustituidos</th><th>Cuota de gastos compartidos</th><th>Costos ajustados</th><th>Resultado</th></tr></thead><tbody>{calculation.result.rows.map(r=><tr key={r.cohortId+":"+r.year}><th>{labels.get(r.cohortId)}</th><td>{r.year}</td>{[r.income,r.originalExpenses,r.removed,r.allocated,r.expenses,r.net].map((v,i)=><td className="numeric" key={i}>{formatCLP(v)}</td>)}</tr>)}</tbody></table></div></section>
        <section className="panel"><h2>Gastos compartidos de la simulación</h2><p>Al repartir un gasto, se descuentan las partidas antiguas del cálculo y se agrega la cuota nueva a cada cohorte. Esto no elimina partidas del presupuesto original.</p>{calculation.result.details.length?calculation.result.details.map(d=><article key={d.id+":"+d.period} className="proration-detail"><div className="panel-title"><div><strong>{d.label} · {d.period}</strong><p>{d.id} · Base {formatCLP(d.amount)} · {d.allocations.filter(a=>a.beneficiary).length} beneficiaria(s)</p></div><button className="text-button danger-text" type="button" onClick={()=>setPlans(prev=>({...prev,[key]:expenses.filter(e=>!(e.id===d.id&&e.period===d.period))}))}>Quitar del plan</button></div><div className="table-wrap"><table className="data-table"><thead><tr><th>Cohorte</th><th>Beneficiaria</th><th>Costo original sustituido</th><th>Cuota de gastos compartidos</th></tr></thead><tbody>{d.allocations.map(a=><tr key={a.cohortId}><th>{labels.get(a.cohortId)}</th><td>{a.beneficiary?"Sí":"No"}</td><td className="numeric">{formatCLP(a.removed)}</td><td className="numeric">{formatCLP(a.allocated)}</td></tr>)}</tbody></table></div><details><summary>Partidas de origen</summary><ul>{d.sourceIds.map(id=>{const s=input.sources.find(s=>s.id===id);return <li key={id}>{labels.get(s?.cohortId??"")} · {s?.label} · {formatCLP(s?.amount??0)}</li>;})}</ul></details></article>):<p>Sin gastos compartidos registrados. Se muestran los montos originales; no se deducen duplicidades automáticamente en esta vista.</p>}</section>
      </>}
    </>}
  </AppShell>;
}
