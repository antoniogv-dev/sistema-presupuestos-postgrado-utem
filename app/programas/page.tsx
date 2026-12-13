"use client";

import Link from "next/link";
import { ProgramExercise } from "@/features/programs/components/ProgramExercise";
import { ImportProgramContext } from "@/features/budgets/components/ImportProgramContext";
import ImportExportPage from "../importar-exportar/page";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";
import { StatusBadge } from "@/components/StatusBadge";
import { formatCLP } from "@/lib/calculations/currency";
import type { AccessRole, CohortBudget, InstitutionalParameters, ProgramCourse, ProgramType, TuitionSource } from "@/lib/calculations/types";
import { CurriculumEditor } from "@/features/programs/components/CurriculumEditor";
import type { ApiBudgetRecord, ApiIdentity, ApiProgram } from "@/lib/mappers/budget-api";
import { numberValue, responseBody, toBudget, tuitionSourceFromRecord } from "@/lib/mappers/budget-api";
import { tuitionSourceForTemplate, tuitionSourceLabel } from "@/lib/programs/tuition-source";

const typeLabels: Record<ProgramType, string> = {
  DOCTORADO: "Doctorado",
  MAGISTER_ACADEMICO: "Magíster académico",
  MAGISTER_PROFESIONAL: "Magíster profesional",
  OTRO: "Otro",
};

const statusLabels = {
  ACTIVO: "Activo",
  INACTIVO: "Inactivo",
  EN_DISENO: "En diseño",
} as const;

type ProgramStatus = keyof typeof statusLabels;

type ProgramForm = {
  id?: string;
  code: string;
  name: string;
  type: ProgramType;
  faculty: string;
  director: string;
  officialDurationSemesters: number;
  status: ProgramStatus;
  costCenter: string;
  versionLabel: string;
  tuitionSource: TuitionSource;
  annualTuition: Record<number, number>;
  curriculumCourses: ProgramCourse[];
};

type Filters = { search: string; type: "TODOS" | ProgramType; status: "TODOS" | ProgramStatus };

const blankFilters: Filters = { search: "", type: "TODOS", status: "ACTIVO" };

function emptyForm(years: number[]): ProgramForm {
  return {
    code: "",
    name: "",
    type: "DOCTORADO",
    faculty: "",
    director: "",
    officialDurationSemesters: 8,
    status: "ACTIVO",
    costCenter: "",
    versionLabel: "1",
    tuitionSource: "PLANTILLA_DOCTORADO",
    annualTuition: Object.fromEntries(years.map((year) => [year, 0])),
    curriculumCourses: [],
  };
}

function sourceFromApi(record: ApiProgram): TuitionSource {
  const values = record.annualTuitions ?? [];
  if (!values.length) return tuitionSourceForTemplate(record.type);
  if (values.some((item) => item.source === "PROPIO")) return "PROPIO";
  return tuitionSourceFromRecord(
    String(values[0]?.source ?? "PLANTILLA_DOCTORADO"),
    values[0]?.templateType,
  );
}

function completeAnnualTuition(values: Record<number, number>, years: number[]): Record<number, number> {
  const ordered = [...years].sort((a, b) => a - b);
  const positive = ordered.filter((year) => numberValue(values[year]) > 0);
  if (!positive.length) return Object.fromEntries(ordered.map((year) => [year, 0]));
  return Object.fromEntries(ordered.map((year) => {
    const exact = numberValue(values[year]);
    if (exact > 0) return [year, exact];
    const previous = positive.filter((candidate) => candidate < year).at(-1);
    const next = positive.find((candidate) => candidate > year);
    const sourceYear = previous ?? next ?? positive[0];
    return [year, numberValue(values[sourceYear])];
  }));
}

function formFromRecord(record: ApiProgram, years: number[]): ProgramForm {
  const annual = Object.fromEntries(years.map((year) => [year, 0]));
  for (const value of record.annualTuitions ?? []) annual[value.year] = numberValue(value.amount);
  const completedAnnual = completeAnnualTuition(annual, years);
  return {
    id: record.id,
    code: record.code,
    name: record.name,
    type: record.type,
    faculty: record.faculty,
    director: record.director,
    officialDurationSemesters: record.officialDurationSemesters,
    status: record.status,
    costCenter: record.costCenter ?? "",
    versionLabel: record.versionLabel ?? "1",
    tuitionSource: sourceFromApi(record),
    annualTuition: completedAnnual,
    curriculumCourses: (record.curriculumCourses ?? []).map((item, index) => ({
      id: String(item.id ?? `course-${index}`),
      code: typeof item.code === "string" ? item.code : "",
      name: String(item.name ?? "Asignatura"),
      semester: Math.max(1, Math.round(numberValue(item.semester) || 1)),
      kind: String(item.kind ?? "OBLIGATORIA") as ProgramCourse["kind"],
      weeks: Math.max(1, Math.round(numberValue(item.weeks) || 18)),
      sections: Math.max(1, Math.round(numberValue(item.sections) || 1)),
      theoryWeeklyHours: Math.max(0, numberValue(item.theoryWeeklyHours)), laboratoryWeeklyHours: Math.max(0, numberValue(item.laboratoryWeeklyHours)), workshopWeeklyHours: Math.max(0, numberValue(item.workshopWeeklyHours)), directWeeklyHours: Math.max(0, numberValue(item.directWeeklyHours)), autonomousWeeklyHours: 0,
      teachingMode: String(item.teachingMode ?? "SINCRONICA") as ProgramCourse["teachingMode"], asynchronousRateFactor: Math.max(0, Math.min(1, numberValue(item.asynchronousRateFactor ?? 0.5))),
      sharedWithProgramIds: Array.isArray(item.sharedWithProgramIds) ? item.sharedWithProgramIds.map(String) : [], allocationRate: Math.max(0, Math.min(1, numberValue(item.allocationRate ?? 1))), sctCredits: Math.max(0, numberValue(item.sctCredits)), prerequisites: typeof item.prerequisites === "string" ? item.prerequisites : "", position: Math.max(0, Math.round(numberValue(item.position ?? index))),
    })),
  };
}

function canCreate(roles: AccessRole[]) {
  return roles.includes("ADMIN") || roles.includes("GESTOR") || roles.includes("CREADOR");
}

function canModify(roles: AccessRole[]) {
  return roles.includes("ADMIN") || roles.includes("GESTOR");
}

export default function ProgramsPage() {
  const [records, setRecords] = useState<ApiProgram[]>([]);
  const [budgets,setBudgets]=useState<CohortBudget[]>([]);
  const [center,setCenter]=useState("");
  const [catalogError,setCatalogError]=useState("");
  const [budgetError,setBudgetError]=useState("");
  const [budgetLoading,setBudgetLoading]=useState(true);
  const [programId,setProgramId]=useState("");
  const [showImport,setShowImport]=useState(false);
  const [parameters, setParameters] = useState<InstitutionalParameters | null>(null);
  const [identity, setIdentity] = useState<ApiIdentity | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [draftFilters, setDraftFilters] = useState<Filters>(blankFilters);
  const [filters, setFilters] = useState<Filters>(blankFilters);
  const [showEditor, setShowEditor] = useState(false);
  const [form, setForm] = useState<ProgramForm>(() => emptyForm([2026, 2027, 2028, 2029, 2030]));

  const years = useMemo(() => {
    if (!parameters) return [2026, 2027, 2028, 2029, 2030];
    const set = new Set<number>();
    for (const table of Object.values(parameters.tuitionTemplates)) {
      Object.keys(table).forEach((year) => set.add(Number(year)));
    }
    Object.keys(parameters.annualEnrollmentFee).forEach((year) => set.add(Number(year)));
    return [...set].filter(Number.isFinite).sort((a, b) => a - b);
  }, [parameters]);

  async function load() {
    setLoading(true);setBudgetLoading(true);
    setError("");setCatalogError("");setBudgetError("");
    // The catalogue does not depend on the budget API being available.
    try {
      const [programsResponse, parametersResponse, meResponse] = await Promise.all([
        fetch("/api/programs?includeInactive=1", { cache: "no-store" }),
        fetch("/api/parameters", { cache: "no-store" }),
        fetch("/api/me", { cache: "no-store" }),
      ]);
      const [programs, parameterValues, me] = await Promise.all([
        responseBody<ApiProgram[]>(programsResponse),
        responseBody<InstitutionalParameters>(parametersResponse),
        responseBody<ApiIdentity>(meResponse),
      ]);
      setRecords(programs);
      setParameters(parameterValues);
      setIdentity(me);
    } catch (reason) {
      setCatalogError(reason instanceof Error ? reason.message : "No fue posible cargar los programas.");
    } finally {
      setLoading(false);
    }
    try {
      const budgetRecords = await responseBody<ApiBudgetRecord[]>(await fetch("/api/budgets",{cache:"no-store"}));
      setBudgets(budgetRecords.map(toBudget));
    } catch(reason) {
      setBudgetError(reason instanceof Error?reason.message:"No fue posible cargar los presupuestos.");
    } finally { setBudgetLoading(false); }
  }

  function changeCatalogCenter(value:string){
    setCenter(value);
    try{sessionStorage.setItem("utem:programas:centro",value);}catch{/* Storage may be disabled. */}
  }

  function openProgram(id:string){
    setProgramId(id);setShowImport(false);
    const url=new URL(window.location.href);
    if(id)url.searchParams.set("program",id);else url.searchParams.delete("program");
    window.history.replaceState(window.history.state,"",url);
    if(id)window.scrollTo({top:0,behavior:"smooth"});
  }

  useEffect(() => { const p=new URLSearchParams(window.location.search).get("program"); if(p)setProgramId(p); try{setCenter(sessionStorage.getItem("utem:programas:centro")??"");}catch{/* Storage may be disabled. */} void load(); }, []);

  useEffect(() => {
    if (!showEditor || form.id) return;
    setForm((current) => ({ ...emptyForm(years), type: current.type }));
  }, [years, showEditor, form.id]);

  const filtered = useMemo(() => records.filter((program) => {
    const search = filters.search.trim().toLocaleLowerCase("es-CL");
    const matchesSearch = !search || [program.code, program.name, program.director, program.faculty]
      .some((value) => value.toLocaleLowerCase("es-CL").includes(search));
    const matchesType = filters.type === "TODOS" || program.type === filters.type;
    const matchesStatus = filters.status === "TODOS" || program.status === filters.status;
    return matchesSearch && matchesType && matchesStatus && (!center||(program.costCenter??"__PENDING__")===center);
  }), [records, filters,center]);

  function startCreate() {
    setMessage("");
    setError("");
    setForm(emptyForm(years));
    setShowEditor(true);
  }

  function startEdit(record: ApiProgram) {
    setMessage("");
    setError("");
    setForm(formFromRecord(record, years));
    setShowEditor(true);
  }

  function changeType(type: ProgramType) {
    setForm((current) => ({
      ...current,
      type,
      tuitionSource: current.tuitionSource === "PROPIO" ? "PROPIO" : tuitionSourceForTemplate(type),
    }));
  }

  function applyTuitionTemplate() {
    if (!parameters || form.tuitionSource === "PROPIO") return;
    const templateType: ProgramType = form.tuitionSource === "PLANTILLA_MAGISTER_ACADEMICO"
      ? "MAGISTER_ACADEMICO"
      : form.tuitionSource === "PLANTILLA_MAGISTER_PROFESIONAL"
        ? "MAGISTER_PROFESIONAL"
        : "DOCTORADO";
    const template = parameters.tuitionTemplates[templateType] ?? {};
    setForm((current) => ({
      ...current,
      annualTuition: Object.fromEntries(years.map((year) => [year, template[year] ?? current.annualTuition[year] ?? 0])),
    }));
    setMessage(`${tuitionSourceLabel(form.tuitionSource)} aplicada a los años disponibles.`);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    setError("");
    try {
      const completedAnnual = completeAnnualTuition(form.annualTuition, years);
      const tuitionValues = years.map((year) => ({
        year,
        amount: Math.round(completedAnnual[year] ?? 0),
        source: form.tuitionSource,
      }));
      const payload = {
        code: form.code,
        name: form.name,
        type: form.type,
        faculty: form.faculty,
        director: form.director,
        officialDurationSemesters: form.officialDurationSemesters,
        status: form.status,
        costCenter: form.costCenter || null,
        versionLabel: form.versionLabel.trim() || "1",
        annualTuitions: tuitionValues,
        curriculumCourses: form.curriculumCourses.map((course, position) => ({ ...course, autonomousWeeklyHours: 0, position })),
      };
      const programResponse = await fetch(form.id ? `/api/programs/${form.id}` : "/api/programs", {
        method: form.id ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      await responseBody<ApiProgram>(programResponse);
      await load();
      setShowEditor(false);
      setMessage(form.id ? "Programa modificado correctamente." : "Programa agregado correctamente.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No fue posible guardar el programa.");
    }
  }

  const roles = identity?.roles ?? [];
  const activeProgram=records.find(p=>p.id===programId);

  return <AppShell>
    <PageHeader
      eyebrow="Maestro institucional"
      title="Programas de postgrado"
      description="Catálogo de programas, responsables, aranceles y malla curricular institucional por programa."
      actions={<button className="button primary" type="button" disabled={!canCreate(roles)} onClick={startCreate}>Agregar programa</button>}
    />

    {catalogError&&<div className="notice warning" role="alert"><strong>No se pudieron cargar los datos del catálogo</strong><p>{catalogError}</p><button className="button secondary" onClick={()=>void load()}>Reintentar</button></div>}
    {budgetError&&<div className="notice warning" role="alert"><strong>No se pudieron cargar los presupuestos</strong><p>{budgetError}</p><p>El catálogo de programas es independiente. No se presentan cifras presupuestarias sin una consulta correcta.</p><button className="button secondary" onClick={()=>void load()}>Reintentar</button></div>}
    {error ? <div className="notice warning"><strong>Error</strong><p>{error}</p></div> : null}
    {message ? <div className="notice success"><strong>Actualización</strong><p>{message}</p></div> : null}

    {activeProgram&&parameters&&!catalogError&&<><div className="workspace-actions"><button className="button secondary" type="button" onClick={()=>openProgram("")}>Volver al catálogo</button><Link className="button secondary" href={`/presupuestos?program=${encodeURIComponent(activeProgram.id)}`}>Formulación individual</Link></div><p><strong>Centro de costo actual:</strong> {activeProgram.costCenter||"Pendiente"} · {activeProgram.code}</p>
      {budgetLoading?<p role="status">Cargando presupuestos del programa…</p>:budgetError?<p>Ejercicio no disponible mientras falle la consulta de presupuestos.</p>:<ProgramExercise key={activeProgram.id} budgets={budgets} parameters={parameters} programId={activeProgram.id} programName={activeProgram.name} canImport={roles.includes("CREADOR")||roles.includes("GESTOR")||roles.includes("ADMIN")} onImport={()=>setShowImport(true)}/> }
      {showImport&&!budgetLoading&&!budgetError&&<section className="panel"><div className="panel-title"><h2>Carga en {activeProgram.name}</h2><button className="button secondary" type="button" onClick={()=>setShowImport(false)}>Cerrar carga</button></div><ImportProgramContext.Provider value={{programId:activeProgram.id,costCenter:activeProgram.costCenter,onImported:()=>void load()}}><ImportExportPage/></ImportProgramContext.Provider></section>}
    </>}
    {showEditor ? <section className="panel program-editor">
      <div className="panel-title"><div><h2>{form.id ? "Modificar programa" : "Agregar programa"}</h2><p>Complete la ficha y defina la fuente del arancel anual.</p></div><button className="button secondary" type="button" onClick={() => setShowEditor(false)}>Cerrar</button></div>
      <form onSubmit={save}>
        <div className="form-grid program-form-grid">
          <label>Código<input required maxLength={30} value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })} /></label>
          <label className="span-2">Nombre<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label>Tipo<select value={form.type} onChange={(event) => changeType(event.target.value as ProgramType)}>{Object.entries(typeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Facultad<input required value={form.faculty} onChange={(event) => setForm({ ...form, faculty: event.target.value })} /></label>
          <label>Director/a<input required value={form.director} onChange={(event) => setForm({ ...form, director: event.target.value })} /></label>
          <label>Duración (semestres)<input type="number" min="1" max="16" value={form.officialDurationSemesters} onChange={(event) => setForm({ ...form, officialDurationSemesters: numberValue(event.target.value) })} /></label>
          <label>Centro de costo<input value={form.costCenter} onChange={(event) => setForm({ ...form, costCenter: event.target.value })} /></label>
          <label>Versión del programa / plan<input required value={form.versionLabel} onChange={(event) => setForm({ ...form, versionLabel: event.target.value })} /></label>
          <label>Estado<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as ProgramStatus })}>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>

        <div className="tuition-editor">
          <div className="panel-title"><div><h3>Arancel anual</h3><p>Puede registrar valores propios o utilizar cualquiera de las tres plantillas institucionales.</p></div></div>
          <div className="tuition-toolbar">
            <label>Fuente del arancel<select value={form.tuitionSource} onChange={(event) => setForm({ ...form, tuitionSource: event.target.value as TuitionSource })}>
              <option value="PROPIO">Arancel propio del programa</option>
              <option value="PLANTILLA_DOCTORADO">Plantilla Doctoral</option>
              <option value="PLANTILLA_MAGISTER_ACADEMICO">Plantilla Magíster Académico</option>
              <option value="PLANTILLA_MAGISTER_PROFESIONAL">Plantilla Magíster Profesional</option>
            </select></label>
            <button type="button" className="button secondary" disabled={form.tuitionSource === "PROPIO" || !parameters} onClick={applyTuitionTemplate}>Aplicar plantilla</button>
          </div>
          <div className="table-wrap"><table className="data-table"><thead><tr><th>Concepto</th>{years.map((year) => <th className="numeric" key={year}>{year}</th>)}</tr></thead><tbody><tr><th>Arancel</th>{years.map((year) => <td key={year}><input aria-label={`Arancel ${year}`} className="numeric-input" type="number" min="0" value={form.annualTuition[year] ?? 0} onChange={(event) => setForm({ ...form, annualTuition: { ...form.annualTuition, [year]: numberValue(event.target.value) } })} /></td>)}</tr></tbody></table></div>
        </div>

        <CurriculumEditor
          courses={form.curriculumCourses}
          programs={records}
          currentProgramId={form.id}
          durationSemesters={form.officialDurationSemesters}
          onChange={(curriculumCourses) => setForm((current) => ({ ...current, curriculumCourses }))}
          onMessage={(value, isError) => { if (isError) { setError(value); setMessage(""); } else { setMessage(value); setError(""); } }}
        />

        <div className="form-actions-row"><button className="button primary" type="submit" disabled={!form.id && !form.curriculumCourses.length}>{form.id ? "Guardar modificaciones" : "Agregar programa"}</button><button className="button secondary" type="button" onClick={() => setShowEditor(false)}>Cancelar</button></div>
      </form>
    </section> : null}

    <section className="panel">
      <div className="panel-title"><div><h2>Buscar y filtrar</h2><p>Defina los criterios y pulse “Aplicar filtros”.</p></div></div>
      <div className="filter-bar program-filter-bar">
        <label>Centro de costo actual<select value={center} onChange={e=>{changeCatalogCenter(e.target.value);openProgram("");}}><option value="">Todos</option>{[...new Set(records.map(p=>p.costCenter??"__PENDING__"))].sort().map(c=><option key={c} value={c}>{c==="__PENDING__"?"Sin centro registrado":c}</option>)}</select></label>
        <label>Buscar programa<input type="search" placeholder="Código, nombre, director o facultad" value={draftFilters.search} onChange={(event) => setDraftFilters({ ...draftFilters, search: event.target.value })} /></label>
        <label>Tipo<select value={draftFilters.type} onChange={(event) => setDraftFilters({ ...draftFilters, type: event.target.value as Filters["type"] })}><option value="TODOS">Todos</option>{Object.entries(typeLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        <label>Estado<select value={draftFilters.status} onChange={(event) => setDraftFilters({ ...draftFilters, status: event.target.value as Filters["status"] })}><option value="TODOS">Todos</option>{Object.entries(statusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        <div className="filter-actions"><button className="button primary" type="button" onClick={() => setFilters(draftFilters)}>Aplicar filtros</button><button className="button secondary" type="button" onClick={() => { setDraftFilters(blankFilters); setFilters(blankFilters); }}>Limpiar</button></div>
      </div>
    </section>

    <section className="panel">
      <div className="panel-title"><div><h2>Programas</h2><p>{loading ? "Cargando…" : catalogError?"Catálogo no disponible":`${filtered.length} de ${records.length} programas visibles.`}</p></div></div>
      <div className="table-wrap"><table className="data-table"><thead><tr><th>Código</th><th>Programa</th><th>Versión</th><th>Tipo</th><th>Facultad</th><th>Director</th><th>Duración</th><th className="numeric">Arancel 2027</th><th>Fuente</th><th>Malla</th><th>Estado</th><th>Acción</th></tr></thead><tbody>
        {!loading && !catalogError && filtered.length ? filtered.map((program) => {
          const tuition2027 = program.annualTuitions?.find((item) => item.year === 2027);
          const source = tuition2027
            ? tuitionSourceFromRecord(String(tuition2027.source), tuition2027.templateType)
            : sourceFromApi(program);
          return <tr key={program.id}>
            <th>{program.code}</th>
            <td><strong>{program.name}</strong><small>{program.costCenter ? `Centro de costo ${program.costCenter}` : "Sin centro de costo registrado"}</small></td>
            <td>{program.versionLabel ?? "1"}</td>
            <td>{typeLabels[program.type]}</td><td>{program.faculty}</td><td>{program.director}</td><td>{program.officialDurationSemesters} semestres</td>
            <td className="numeric">{formatCLP(numberValue(tuition2027?.amount))}</td><td>{tuitionSourceLabel(source)}</td><td>{program.curriculumCourses?.length ?? 0} registros</td><td><StatusBadge status={statusLabels[program.status]} /></td>
            <td><button className="text-button" type="button" disabled={!canModify(roles)} onClick={() => startEdit(program)}>Modificar programa</button><div className="program-context-links"><button className="button primary" type="button" onClick={()=>openProgram(program.id)}>Abrir ficha y presupuestos</button><Link href={`/consolidado-programa?program=${encodeURIComponent(program.id)}`}>Piloto de prorrateo</Link><Link href="/seguimiento">Pendientes e historial</Link>{program.type === "MAGISTER_PROFESIONAL" ? <Link href="/planes-anuales">Planes anuales</Link> : null}</div></td>
          </tr>;
        }) : <tr><td colSpan={12}>{loading ? "Cargando programas…" : catalogError?"No se pudieron cargar los datos.":"No hay programas que coincidan con los filtros."}</td></tr>}
      </tbody></table></div>
    </section>
  </AppShell>;
}
