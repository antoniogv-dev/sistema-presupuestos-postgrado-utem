"use client";

import { useState } from "react";
import { formatCLP } from "@/lib/calculations/currency";
import type { ProgramType } from "@/lib/calculations/types";
import { STAFF, type StaffKey } from "@/lib/finance/approved-memo-ledger";
import type { documentedProgramRows } from "@/lib/finance/documented-program-balance";
import { proposeStaffAllocation, type Term } from "@/lib/finance/documented-staff-adjustment";
import { createTableWorkbookXlsx } from "@/lib/export/xlsx";

type Row = ReturnType<typeof documentedProgramRows>[number];
const id = ({snapshot}:Row)=>[snapshot.startYear,snapshot.startSemester,snapshot.academicVersion].join("-");
const label = ({snapshot}:Row)=>`${snapshot.startYear}-${snapshot.startSemester}S · V${snapshot.academicVersion}`;

export function DocumentedStaffAdjustment({rows,year,programCode,programType}:{
  rows:Row[];year:number;programCode:string;programType?:ProgramType;
}) {
  const [item,setItem]=useState<StaffKey>("direction");
  const [terms,setTerms]=useState<Record<string,Term[]>>({});
  const [annual,setAnnual]=useState("");
  const [first,setFirst]=useState("");
  const [second,setSecond]=useState("");
  if (!programType || programType==="OTRO") return null;
  const professional=programType==="MAGISTER_PROFESIONAL";
  const allowed=(r:Row,t:Term)=>r.flow.period!==`${year}-${t===1?2:1}S` &&
    (r.snapshot.startYear<year || r.snapshot.startSemester<=t);
  const bases=professional?[first,second]:[annual];
  const cohortData=rows.map(r=>({
    id:id(r),terms:(terms[id(r)]??[]).filter(t=>allowed(r,t)),original:r.flow.detail?.staff[item].amount??null,
  }));
  const itemLabel=STAFF.find(([key])=>key===item)?.[1]??item;
  let error="", result:ReturnType<typeof proposeStaffAllocation>|null=null;
  if (bases.every(v=>v.trim()!=="")) {
    try { result=proposeStaffAllocation(professional?"semester":"annual",cohortData,bases.map(Number)); }
    catch (e) { error=e instanceof Error?e.message:"No se pudo calcular el ajuste."; }
  }
  const columns=["Cohorte","Respaldo","Según memo",...(professional?["Propuesta 1S","Propuesta 2S"]:[]),"Propuesta anual","Diferencia"];
  const total=(get:(r:NonNullable<typeof result>[number])=>number)=>result?.reduce((s,r)=>s+get(r),0)??0;
  function exportProposal(){
    if (!result) return;
    const data=createTableWorkbookXlsx("Propuesta de prorrateo",[
      {name:"Propuesta",rows:[
        ["Estado","Propuesta no aprobada; no usar para carga oficial"],["Programa",programCode],["Ejercicio",year],["Partida",itemLabel],
        ["Criterio",professional?"Gasto único por semestre, entre cohortes simultáneas":"Gasto único anual, en partes iguales"],
        columns,...result.map((r,i)=>[label(rows[i]),rows[i].snapshot.memoReference,r.original,...(professional?r.byPeriod:[]),r.proposed,r.delta]),
        ["Total","",total(r=>r.original),...(professional?[total(r=>r.byPeriod[0]),total(r=>r.byPeriod[1])]:[]),total(r=>r.proposed),total(r=>r.delta)],
      ]},
    ]);
    const url=URL.createObjectURL(new Blob([new Uint8Array(data).buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
    const anchor=document.createElement("a");anchor.href=url;anchor.download=`propuesta-prorrateo-${programCode}-${year}-${item}.xlsx`;
    document.body.appendChild(anchor);anchor.click();anchor.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1500);
  }

  return <details className="proration-detail"><summary>Simular ajuste de Dirección, Asistencia o Tutoría</summary>
    <p><strong>Propuesta no aprobada.</strong> Revise que estén todas las cohortes y confirme el monto único de la partida para el programa, no la suma de los memos. Esta vista no modifica los presupuestos ni la carga docente.</p>
    <p>{professional?"Confirme los semestres en que cada cohorte está activa según sus respaldos. El monto de cada semestre se reparte solo entre las cohortes que coinciden.":"Doctorados y magísteres académicos: el monto anual se reparte por igual entre las cohortes documentadas del ejercicio."}</p>
    <label>Partida <select value={item} onChange={e=>{setItem(e.target.value as StaffKey);setAnnual("");setFirst("");setSecond("");}}>
      {STAFF.map(([key,name])=><option value={key} key={key}>{name}</option>)}
    </select></label>
    {professional && <div className="table-wrap"><table className="data-table"><thead><tr><th scope="col">Cohorte</th><th scope="col">Activa 1S</th><th scope="col">Activa 2S</th></tr></thead><tbody>
      {rows.map(r=><tr key={id(r)}><th scope="row">{label(r)}</th>{([1,2] as const).map(t=><td key={t}>
        <input type="checkbox" aria-label={`${label(r)} activa ${t}S`} disabled={!allowed(r,t)} checked={terms[id(r)]?.includes(t)??false}
          onChange={e=>{const checked=e.target.checked;setTerms(old=>({...old,[id(r)]:checked?[...(old[id(r)]??[]),t]:(old[id(r)]??[]).filter(v=>v!==t)}));}}/>
      </td>)}</tr>)}
    </tbody></table></div>}
    <div className="form-grid cols-2">{professional?<><label>Monto único 1S (CLP)<input type="number" step="1" min="0" value={first} onChange={e=>setFirst(e.target.value)}/></label>
      <label>Monto único 2S (CLP)<input type="number" step="1" min="0" value={second} onChange={e=>setSecond(e.target.value)}/></label></>:
      <label>Monto único anual (CLP)<input type="number" step="1" min="0" value={annual} onChange={e=>setAnnual(e.target.value)}/></label>}</div>
    {cohortData.some(c=>c.original===null)&&<p>Falta cotejar la partida en: {rows.filter((_,i)=>cohortData[i].original===null).map(label).join(", ")}.</p>}
    {error&&<p role="alert">{error}</p>}
    {result&&<><div className="table-wrap"><table className="data-table"><thead><tr>{columns.map(c=><th scope="col" key={c}>{c}</th>)}</tr></thead><tbody>
      {result.map((r,i)=><tr key={r.id}><th scope="row">{label(rows[i])}</th><td>Memo {rows[i].snapshot.memoReference}</td>
        {[r.original,...(professional?r.byPeriod:[]),r.proposed,r.delta].map((v,j)=><td className="numeric" key={j}>{formatCLP(v)}</td>)}</tr>)}
      </tbody><tfoot><tr><th scope="row">Total {year}</th><td />{[total(r=>r.original),...(professional?[total(r=>r.byPeriod[0]),total(r=>r.byPeriod[1])]:[]),total(r=>r.proposed),total(r=>r.delta)].map((v,i)=><td className="numeric" key={i}>{formatCLP(v)}</td>)}</tr></tfoot></table></div>
      <button className="button secondary" type="button" onClick={exportProposal}>Descargar propuesta en Excel</button></>}
  </details>;
}
