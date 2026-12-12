import type { exerciseConsolidation } from "../calculations/consolidation";
import { createTableWorkbookXlsx, type TableWorkbookSheet } from "./xlsx";
export function exerciseWorkbookSheets(view:ReturnType<typeof exerciseConsolidation>):TableWorkbookSheet[]{
  const cc=(value:string)=>value==="__PENDING__"?"Pendiente de respaldo":value;
  return [
    {name:"Consolidado",rows:[["Ejercicio",view.year],["Alcance",view.scope==="WORK"?"Trabajo":"Oficial: aprobados"],["Programa",view.programId||"Todos"],["Centro de costo",cc(view.center)||"Todos"],["Base","Montos originales por cohorte, sin nueva normalización"],["Ingresos","Gastos","Resultado"],[view.totals.income,view.totals.expenses,view.totals.net]]},
    {name:"Cohortes",rows:[["Identidad","Cohorte","Programa","Inicio","Versión académica","Revisión cohorte","Edición interna","Estado","Centro histórico","Respaldo","Ingresos","Gastos","Resultado"],...view.rows.map(r=>[r.cohortId,r.cohort,r.programCode,r.start,r.academicVersion,r.revision,r.editVersion,r.status,cc(r.center),r.evidence,r.income,r.expenses,r.net])]},
    {name:"Centros de costo",rows:[["Centro histórico","Ingresos","Gastos","Resultado"],...view.centers.map(r=>[cc(r.code),r.income,r.expenses,r.net])]},
    {name:"Fuera del flujo",rows:[["Cohorte","Concepto","Tipo","Monto informativo (no sumado)"],...view.obligations.map(r=>[r.cohort,r.label,r.kind,r.amount])]},
    {name:"Identidades por revisar",rows:[["Registro","Cohorte","Inicio","Advertencia"],...view.ambiguous.map(b=>[b.id,b.cohortName,`${b.startYear}-${b.startSemester}S`,"Identidad histórica sin vínculo confirmado"])]}
  ];
}
export function createExerciseWorkbook(view:ReturnType<typeof exerciseConsolidation>){return createTableWorkbookXlsx("Ejercicio presupuestario",exerciseWorkbookSheets(view));}
