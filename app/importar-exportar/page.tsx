"use client";

import { useContext, useEffect, useMemo, useState } from "react";
import { ImportProgramContext } from "@/features/budgets/components/ImportProgramContext";
import { formatCLP } from "@/lib/calculations/currency";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";
import { calculateBudget, defaultAnnualOverrideForYear, overheadApplies, programTypeParameters } from "@/lib/calculations/budget-engine";
import { buildConsolidationGroups } from "@/lib/calculations/consolidation";
import { getActivePeriods, getActiveYears } from "@/lib/calculations/periods";
import type { BudgetAnnualOverride, CohortBudget, InstitutionalParameters, Program, SemesterParameters } from "@/lib/calculations/types";
import { institutionalParameters as fallbackParameters } from "@/lib/demo-data";
import { downloadAuditCsv, downloadBudgetMemorandum, downloadBudgetPdf, downloadBudgetXlsx, downloadConsolidationCsv, downloadConsolidationXlsx } from "@/lib/export/download";
import { analyzeBudgetFile, pendingImportedBudgetFields, type ImportedBudgetAnalysis } from "@/lib/import/budget-file-import";
import { parseApprovedFlowText, reconcileAnnualSourceFlows } from "@/lib/import/approved-flow-reconciliation";
import { applyApprovedParameters, approvedAnnualFields, approvedSemesterFields, type AnnualMemoInput, type SemesterMemoInput } from "@/lib/import/approved-parameter-overrides";
import type { ApiBudgetRecord, ApiIdentity, ApiProgram } from "@/lib/mappers/budget-api";
import { responseBody, toBudget, toProgram } from "@/lib/mappers/budget-api";
import { hasExistingImportCohort } from "@/lib/import/import-cohort-identity";
import { buildDashboardOffer2027 } from "@/lib/integrations/dashboard-offer-2027";

const numberOr = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? value : fallback;

const normalizeProgramMatch = (value: string | undefined) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function completeSemester(
  year: number,
  semester: 1 | 2,
  students: number,
  imported?: ImportedBudgetAnalysis["semesters"][number],
): SemesterParameters {
  return {
    year,
    semester,
    activeStudents: Math.max(0, Math.round(numberOr(imported?.activeStudents, students))),
    graduatingStudents: Math.max(0, Math.round(numberOr(imported?.graduatingStudents, 0))),
    directTeachingHours: Math.max(0, numberOr(imported?.directTeachingHours, 0)),
    synchronousTeachingHours: Math.max(0, numberOr(imported?.synchronousTeachingHours, 0)),
    asynchronousTeachingHours: Math.max(0, numberOr(imported?.asynchronousTeachingHours, 0)),
    replacementTeachingHours: Math.max(0, numberOr(imported?.replacementTeachingHours, 0)),
    electiveSubjects: Math.max(0, Math.round(numberOr(imported?.electiveSubjects, 0))),
    electiveSections: Math.max(0, Math.round(numberOr(imported?.electiveSections, 0))),
    specializedCourses: Math.max(0, Math.round(numberOr(imported?.specializedCourses, 0))),
    specializedSections: Math.max(0, Math.round(numberOr(imported?.specializedSections, 0))),
    internalTuitionScholarshipStudents: Math.max(0, Math.round(numberOr(imported?.internalTuitionScholarshipStudents, 0))),
    internalTuitionScholarshipCoverage: Math.min(1, Math.max(0, numberOr(imported?.internalTuitionScholarshipCoverage, 1))),
    maintenanceScholarshipStudents: Math.max(0, Math.round(numberOr(imported?.maintenanceScholarshipStudents, 0))),
    maintenanceScholarshipMonths: Math.max(0, Math.round(numberOr(imported?.maintenanceScholarshipMonths, 0))),
    notes: typeof imported?.notes === "string" ? imported.notes : "",
  };
}

function cleanAnnualPatch(value: ImportedBudgetAnalysis["annualValues"][number] | undefined): Partial<BudgetAnnualOverride> {
  if (!value) return {};
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => key !== "year" && (typeof item === "boolean" || (typeof item === "number" && Number.isFinite(item))))) as Partial<BudgetAnnualOverride>;
}

const roundClp = (value: number) => Math.max(0, Math.round(Number.isFinite(value) ? value : 0));

function normalizeAnnualOverrideForImport(value: BudgetAnnualOverride): BudgetAnnualOverride {
  return {
    ...value,
    maintenanceScholarshipMonthlyValue: roundClp(value.maintenanceScholarshipMonthlyValue),
    annualEnrollmentFee: roundClp(value.annualEnrollmentFee),
    annualTuition: roundClp(value.annualTuition),
    thesisGuidancePerGraduatingStudent: roundClp(value.thesisGuidancePerGraduatingStudent),
    annualDirection: roundClp(value.annualDirection),
    annualAssistance: roundClp(value.annualAssistance),
    annualOtherNonAcademicHonoraria: roundClp(value.annualOtherNonAcademicHonoraria),
    annualOperational: roundClp(value.annualOperational),
    annualSoftware: roundClp(value.annualSoftware),
    annualDiffusion: roundClp(value.annualDiffusion),
    annualCongressesInternships: roundClp(value.annualCongressesInternships),
    annualBooksPublications: roundClp(value.annualBooksPublications),
    annualTravelFreight: roundClp(value.annualTravelFreight),
    annualPerDiem: roundClp(value.annualPerDiem),
    annualFoodBeverages: roundClp(value.annualFoodBeverages),
    annualOtherCosts: roundClp(value.annualOtherCosts),
  };
}

function prepareImportedBudget(
  analysis: ImportedBudgetAnalysis,
  program: Program,
  parameters: InstitutionalParameters,
) {
  const parameterYears = Object.keys(parameters.annualEnrollmentFee).map(Number).filter(Number.isFinite);
  const importedYears = analysis.annualValues.map((item) => item.year).filter(Number.isFinite).sort((a, b) => a - b);
  const parameterFallbackYear = program.type === "MAGISTER_PROFESIONAL" ? 2027 : Math.min(...parameterYears);
  const fallbackYear = importedYears[0] ?? (Number.isFinite(parameterFallbackYear) ? parameterFallbackYear : new Date().getFullYear() + 1);
  const startYear = analysis.startYear ?? fallbackYear;
  const startSemester = analysis.startSemester ?? 1;
  const durationSemesters = Math.min(8, Math.max(2, Math.round(analysis.durationSemesters ?? program.officialDurationSemesters)));
  const initialStudents = Math.max(0, Math.round(analysis.initialStudents ?? 0));
  const periods = getActivePeriods(startYear, startSemester, durationSemesters);
  const years = getActiveYears(periods);
  const typeParameters = programTypeParameters(parameters, program.type);
  const facultyOverheadRate = overheadApplies(program.type) ? typeParameters.facultyOverheadRate : 0;

  const annualOverrides = years.map((year) => {
    const fallback = defaultAnnualOverrideForYear({ program, facultyOverheadRate }, parameters, year);
    const imported = analysis.annualValues.find((item) => item.year === year);
    let resolved = { ...fallback, ...cleanAnnualPatch(imported), year };
    if (program.type === "MAGISTER_PROFESIONAL") {
      resolved = {
        ...resolved,
        maintenanceScholarshipMonthlyValue: 0,
        ...(Number.isFinite(resolved.synchronousTeachingHourValue) && resolved.synchronousTeachingHourValue > 0
          ? { directTeachingHourValue: resolved.synchronousTeachingHourValue, asynchronousTeachingHourValue: resolved.synchronousTeachingHourValue }
          : {}),
      };
    }
    return normalizeAnnualOverrideForImport(resolved);
  }).filter((item) => Number.isFinite(item.annualTuition) && item.annualTuition > 0);

  const semesters = periods.map((period) => completeSemester(
    period.year,
    period.semester,
    initialStudents,
    analysis.semesters.find((item) => item.year === period.year && item.semester === period.semester),
  ));

  const detectedCohortName = analysis.cohortName?.trim() ?? "";
  const normalizedDetectedCohort = normalizeProgramMatch(detectedCohortName);
  const normalizedProgramCode = normalizeProgramMatch(program.code);
  const cohortName = detectedCohortName && normalizedDetectedCohort.startsWith(normalizedProgramCode)
    ? detectedCohortName
    : `${program.code} ${startYear}-${startSemester}S`;

  return {
    program,
    cohortName,
    startYear,
    startSemester,
    durationSemesters,
    initialStudents,
    facultyOverheadRate,
    enrollmentRecognitionRate: 0,
    programVersionLabel: analysis.programVersionLabel?.trim() || program.versionLabel || "1",
    scholarshipsEnabled: program.type !== "MAGISTER_PROFESIONAL",
    deliveryModality: analysis.deliveryModality ?? "PRESENCIAL",
    annualOverrides,
    semesters: program.type === "MAGISTER_PROFESIONAL" ? semesters.map((semester) => ({ ...semester, internalTuitionScholarshipStudents: 0, maintenanceScholarshipStudents: 0, maintenanceScholarshipMonths: 0 })) : semesters,
    discounts: analysis.discounts.map((item) => ({ ...item, students: Math.max(0, Math.round(item.students)) })),
    externalIncome: analysis.externalIncome.map((item) => ({ ...item, students: Math.max(0, Math.round(item.students)), amountPerStudent: roundClp(item.amountPerStudent) })),
    items: analysis.costs.map((item) => ({ ...item, amount: roundClp(item.amount) })),
  };
}

export default function ImportExportPage() {
  const embedded=useContext(ImportProgramContext);
  const [mode,setMode]=useState<"NEW"|"REVISION">("NEW");
  const [revisionOf,setRevisionOf]=useState("");
  const [openingName,setOpeningName]=useState("");
  const [costCenters,setCostCenters]=useState<NonNullable<CohortBudget["historicalCostCenters"]>>({});
  const [budgets, setBudgets] = useState<CohortBudget[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [identity, setIdentity] = useState<ApiIdentity | null>(null);
  const [parameters, setParameters] = useState<InstitutionalParameters>(() => structuredClone(fallbackParameters));
  const [selectedId, setSelectedId] = useState("");
  const [message, setMessage] = useState("");
  const [messageTone, setMessageTone] = useState<"info" | "warning" | "error">("info");
  const [loading, setLoading] = useState(true);
  const [analysis, setAnalysis] = useState<ImportedBudgetAnalysis | null>(null);
  const [sourceDigest, setSourceDigest] = useState("");
  const [importProgramId, setImportProgramId] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [historicalImport, setHistoricalImport] = useState(false);
  const [confirmedYear, setConfirmedYear] = useState("");
  const [confirmedSemester, setConfirmedSemester] = useState<"1" | "2">("1");
  const [confirmedVersion, setConfirmedVersion] = useState("");
  const [memoNumber, setMemoNumber] = useState("");
  const [memoDate, setMemoDate] = useState("");
  const [memoReference, setMemoReference] = useState("");
  const [memoFlowText, setMemoFlowText] = useState("");
  const [annualMemoInput, setAnnualMemoInput] = useState<AnnualMemoInput>({});
  const [semesterMemoInput, setSemesterMemoInput] = useState<SemesterMemoInput>({});
  const [approvedEnrollmentRecognition, setApprovedEnrollmentRecognition] = useState("");
  const [approvedInitialStudents, setApprovedInitialStudents] = useState("");
  const approvedFlows = useMemo(() => parseApprovedFlowText(memoFlowText), [memoFlowText]);
  const reconciliation = useMemo(() => reconcileAnnualSourceFlows(analysis?.annualSourceFlows ?? [], approvedFlows), [analysis, approvedFlows]);
  const sourceMoney = (value?: number) => value === undefined ? "No reconocido" : "$ " + Math.round(value).toLocaleString("es-CL");

  function exportDashboardOffer2027() {
    const payload = buildDashboardOffer2027(budgets, parameters);
    if (!payload.programs.length) {
      showMessage("No existen cohortes con inicio 2027 almacenadas para exportar.", "warning");
      return;
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "oferta-postgrado-2027-dashboard-matricula.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    const valid = payload.programs.filter((program) => program.ready).length;
    showMessage(`Oferta 2027: ${payload.programs.length} cohorte(s) exportadas; ${valid} listas para importar. Las restantes requieren revisión de sus advertencias.`,
      valid === payload.programs.length ? "info" : "warning");
  }

  function showMessage(text: string, tone: "info" | "warning" | "error" = "info") {
    setMessage(text);
    setMessageTone(tone);
  }

  async function load() {
    setLoading(true);
    try {
      const [budgetRecords, parameterValues, programRecords, me] = await Promise.all([
        responseBody<ApiBudgetRecord[]>(await fetch("/api/budgets", { cache: "no-store" })),
        responseBody<InstitutionalParameters>(await fetch("/api/parameters", { cache: "no-store" })),
        responseBody<ApiProgram[]>(await fetch("/api/programs?includeInactive=1", { cache: "no-store" })),
        responseBody<ApiIdentity>(await fetch("/api/me", { cache: "no-store" })),
      ]);
      const mapped = budgetRecords.map(toBudget);
      const mappedPrograms = programRecords.map(toProgram);
      setBudgets(mapped);
      setPrograms(mappedPrograms);
      if(embedded) setImportProgramId(embedded.programId);
      setIdentity(me);
      setParameters(parameterValues);
      setSelectedId((current) => current && mapped.some((item) => item.id === current) ? current : mapped[0]?.id ?? "");
    } catch (reason) {
      showMessage(reason instanceof Error ? reason.message : "No fue posible cargar la información de interoperabilidad.", "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  const selected = budgets.find((budget) => budget.id === selectedId);
  const result = useMemo(() => selected ? calculateBudget(selected, parameters) : null, [selected, parameters]);
  const institutional = useMemo(() => buildConsolidationGroups(budgets, parameters).find((group) => group.id === "institutional-approved"), [budgets, parameters]);
  const selectedImportProgram = programs.find((program) => program.id === importProgramId);
  const memoPeriods = useMemo(() => {
    const year = Number(confirmedYear);
    if (!historicalImport || !analysis || !selectedImportProgram || !Number.isInteger(year) || year < 2000 || year > 2100) return [];
    return getActivePeriods(year, Number(confirmedSemester) as 1 | 2, Math.min(8, Math.max(2, Math.round(analysis.durationSemesters ?? selectedImportProgram.officialDurationSemesters))));
  }, [historicalImport, analysis, selectedImportProgram, confirmedYear, confirmedSemester]);
  const memoYears = [...new Set(memoPeriods.map((period) => period.year))];
  const importPendingFields = analysis
    ? pendingImportedBudgetFields(analysis).filter((field) => !(field === "Duración del programa" && selectedImportProgram))
    : [];
  const importWarnings = analysis?.warnings.filter((warning) => {
    if (importProgramId && warning.includes("programa; deberá seleccionarlo manualmente")) return false;
    if (selectedImportProgram && warning.includes("No se pudo identificar la duración")) return false;
    return true;
  }) ?? [];

  async function runExport(action: () => void | Promise<void>, success: string) {
    try {
      await action();
      showMessage(success);
    } catch (reason) {
      showMessage(reason instanceof Error ? reason.message : "No fue posible completar la exportación.", "error");
    }
  }

  async function analyzeFile(file: File | null) {
    if (!file) return;
    setAnalyzing(true);
    setAnalysis(null);
    setSourceDigest("");
    showMessage("");
    try {
      const next = await analyzeBudgetFile(file);
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      setSourceDigest(Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join(""));
      setAnalysis(next);
      setMemoFlowText("");
      setAnnualMemoInput({});
      setSemesterMemoInput({});
      setApprovedEnrollmentRecognition("");
      setApprovedInitialStudents("");
      setConfirmedYear(next.startYear ? String(next.startYear) : "");
      setConfirmedSemester(next.startSemester === 2 ? "2" : "1");
      setConfirmedVersion(next.programVersionLabel ?? "");
      const importedCode = normalizeProgramMatch(next.programCode);
      const importedName = normalizeProgramMatch(next.programName);
      const byCode = importedCode ? programs.find((program) => normalizeProgramMatch(program.code) === importedCode) : undefined;
      const byName = importedName ? programs.find((program) => {
        const candidate = normalizeProgramMatch(program.name);
        return candidate === importedName || candidate.includes(importedName) || importedName.includes(candidate);
      }) : undefined;
      const matchedProgram = byCode ?? byName;
      setImportProgramId(embedded?.programId ?? matchedProgram?.id ?? "");
      setOpeningName(next.cohortName?.includes("?")?"":next.cohortName??"");
      setMode("NEW");setRevisionOf("");setCostCenters({});
      showMessage(matchedProgram
        ? `Archivo analizado localmente: ${next.recognized.length} variables reconocidas, confianza ${next.confidence} %. Programa reconocido: ${matchedProgram.code} · ${matchedProgram.name}. Revise la vista previa antes de crear el borrador.`
        : `Archivo analizado localmente: ${next.recognized.length} variables reconocidas, confianza ${next.confidence} %. No se asignó un programa automáticamente; seleccione explícitamente el programa correcto antes de importar.`);
    } catch (reason) {
      showMessage(reason instanceof Error ? reason.message : "No fue posible interpretar el archivo seleccionado.", "error");
    } finally {
      setAnalyzing(false);
    }
  }

  async function persistImportedBudget() {
    if (!analysis || !identity || !importProgramId) return;
    const program = programs.find((item) => item.id === importProgramId);
    if (!program) return;
    const historicalYear = Number(confirmedYear);
    const detectedCode = normalizeProgramMatch(analysis.programCode);
    if (detectedCode && programs.some(item => normalizeProgramMatch(item.code) === detectedCode && item.id !== program.id)) {
      showMessage("El código del archivo corresponde a otro programa. Corrija la selección antes de importar.", "warning");
      return;
    }
    if (program.type === "DOCTORADO" && (analysis.startYear === undefined || analysis.startYear < 2027) && !historicalImport) {
      showMessage("Para una cohorte doctoral histórica, confirme año, semestre y antecedentes de origen en el modo de continuidad.", "warning");
      return;
    }
    if (historicalImport && (!Number.isInteger(historicalYear) || historicalYear < 2000 || historicalYear > 2100 || !confirmedVersion.trim() || !memoNumber.trim() || !memoDate)) {
      showMessage("Para registrar una cohorte de continuidad, confirme año, semestre, versión académica, número y fecha del memorándum.", "warning");
      return;
    }
    setImporting(true);
    showMessage("");
    try {
      const pendingFields = importPendingFields;
      const sourceAnalysis: ImportedBudgetAnalysis = historicalImport ? {
        ...analysis,
        startYear: historicalYear,
        startSemester: Number(confirmedSemester) as 1 | 2,
        programVersionLabel: confirmedVersion.trim(),
        cohortName: `${program.code} ${historicalYear}-${confirmedSemester}S`,
      } : analysis;
      if (historicalImport && approvedInitialStudents.trim()) {
        const students = Number(approvedInitialStudents);
        if (!Number.isInteger(students) || students < 0) throw new Error("Matrícula inicial aprobada inválida.");
        sourceAnalysis.initialStudents = students;
      }
      const basePrepared = prepareImportedBudget(sourceAnalysis, program, parameters);
      const destinationProgramId = program.id;
      const candidate = { programId: destinationProgramId, startYear: basePrepared.startYear, startSemester: basePrepared.startSemester };
      const current = (await responseBody<ApiBudgetRecord[]>(await fetch("/api/budgets", { cache: "no-store" }))).map(toBudget);
      const duplicate=hasExistingImportCohort(current.map(row=>({...row,programId:row.program.id})),candidate);
      const target=current.find(b=>b.id===revisionOf);
      if(mode==="REVISION"&&(!target||!target.cohortId||target.program.id!==candidate.programId||target.startYear!==candidate.startYear||target.startSemester!==candidate.startSemester||target.status==="Reemplazado"))throw new Error("Seleccione una revisión vigente de la misma cohorte.");
      if(mode==="NEW"&&duplicate&&!openingName.trim())throw new Error("Indique un nombre de apertura distinto, por ejemplo 2027-1S B.");
      if(mode==="NEW"&&duplicate&&!window.confirm("Ya existen aperturas con este inicio. Confirme que el archivo corresponde a una NUEVA cohorte independiente, no a una revisión."))return;
      const cohortLabel=mode==="REVISION"&&target?target.cohortName:openingName.trim()||basePrepared.cohortName;
      const supportedCenters={...(mode==="REVISION"?target?.historicalCostCenters??{}:{}),...Object.fromEntries(Object.entries(costCenters).filter(([,v])=>v.code.trim()&&v.evidence.trim()))};
      if(sourceDigest&&current.some(b=>b.program.id===program.id&&b.notes?.includes(sourceDigest))&&!window.confirm("El archivo coincide con un origen ya registrado. Revise si corresponde importar una revisión o una nueva apertura. ¿Continuar de manera expresa?"))return;
      // Historical cohorts of every program type require explicit values before importing.
      if (candidate.startYear < 2027) {
        const years = getActiveYears(getActivePeriods(candidate.startYear, candidate.startSemester, basePrepared.durationSemesters));
        const monetaryFields = ["annualTuition", "annualEnrollmentFee", "directTeachingHourValue", "synchronousTeachingHourValue", "asynchronousTeachingHourValue", "maintenanceScholarshipMonthlyValue", "annualDirection", "annualAssistance", "thesisGuidancePerGraduatingStudent", "annualOperational", "annualSoftware", "annualDiffusion", "annualCongressesInternships"] as const;
        const missing = years.flatMap(year => monetaryFields.filter(field => {
          if(field==="maintenanceScholarshipMonthlyValue"&&program.type==="MAGISTER_PROFESIONAL")return false;
          const value = sourceAnalysis.annualValues.find(row => row.year === year)?.[field];
          const explicit = annualMemoInput[year + ":" + field]?.trim();
          const resolved = explicit ? Number(explicit) : value;
          return typeof resolved !== "number" || !Number.isFinite(resolved) || resolved < 0 ||
            (["annualTuition", "annualEnrollmentFee", "maintenanceScholarshipMonthlyValue","synchronousTeachingHourValue","asynchronousTeachingHourValue"].includes(field) && resolved === 0);
        }).map(field => year + ": " + field));
        if (missing.length) throw new Error("Faltan parámetros históricos verificables o existen ceros que el motor actual reemplazaría por referencias: " + missing.join(", ") + ". Complete los datos en el archivo de origen o en el respaldo antes de importar.");
      }
      if (!window.confirm(`Confirme programa ${program.code} · ${program.name}, cohorte ${candidate.startYear}-${candidate.startSemester}S, versión ${basePrepared.programVersionLabel}. Se creará un borrador; conserve el archivo original. ¿Continuar?`)) return;
      const memoAdjustments = historicalImport
        ? applyApprovedParameters(basePrepared.annualOverrides, basePrepared.semesters, annualMemoInput, semesterMemoInput)
        : { annualOverrides: basePrepared.annualOverrides, semesters: basePrepared.semesters, changes: [] };
      const enrollmentRate = historicalImport && approvedEnrollmentRecognition.trim() ? Number(approvedEnrollmentRecognition) / 100 : basePrepared.enrollmentRecognitionRate;
      if (!Number.isFinite(enrollmentRate) || enrollmentRate < 0 || enrollmentRate > 1) throw new Error("Reconocimiento aprobado de matrícula inválido.");
      const prepared = { ...basePrepared, cohortName:cohortLabel, annualOverrides: memoAdjustments.annualOverrides, semesters: memoAdjustments.semesters, enrollmentRecognitionRate: enrollmentRate };
      const adjustmentNote = historicalImport ? ` Parámetros expresos del memorándum aplicados con prioridad sobre el Excel: ${JSON.stringify({ annual: memoAdjustments.changes, initialStudents: approvedInitialStudents.trim() || null, enrollmentRecognitionPercent: approvedEnrollmentRecognition.trim() || null })}.` : "";
      const comparisonNote = historicalImport && reconciliation.length ? ` Conciliación de totales de origen: ${JSON.stringify(reconciliation)}. Los totales oficiales prevalecen; comprobar que el modelo ajustado reproduce dichos importes sin partidas de compensación.` : "";
      const sourceTotalsNote=analysis.annualSourceFlows?.length?` Totales originales reconocidos (sin alterar): ${JSON.stringify(analysis.annualSourceFlows)}.`:"";
      const provenance = sourceTotalsNote + (sourceDigest ? ` SHA-256 del archivo original: ${sourceDigest}. Conservar el archivo original como respaldo externo.` : "") + (historicalImport ? ` Origen: presupuesto de continuidad ajustado; memorándum N.º ${memoNumber.trim()}, fecha ${memoDate}.${memoReference.trim() ? ` Referencia documental: ${memoReference.trim()}.` : ""} Aprobación externa informada, pendiente de conciliación y validación institucional en el sistema. Revisar costos compartidos antes de activar normalización.${comparisonNote}${adjustmentNote}` : "");
      const pendingNote = pendingFields.length
        ? ` Campos pendientes de completar: ${pendingFields.join(", ")}.`
        : "";

      // El POST inicial crea únicamente un Borrador mínimo y seguro. Los datos reconocidos del
      // archivo se aplican después mediante PUT; de esta forma una variable importada dudosa no
      // puede impedir la creación del Borrador completo.
      const created = await responseBody<{ id: string }>(await fetch("/api/budgets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          programId: program.id,
          revisionOfBudgetId: mode==="REVISION"?revisionOf:undefined,
          historicalCostCenters: supportedCenters,
          cohortName: prepared.cohortName,
          startYear: prepared.startYear,
          startSemester: prepared.startSemester,
          durationSemesters: prepared.durationSemesters,
          initialStudents: prepared.initialStudents,
          facultyOverheadRate: prepared.facultyOverheadRate,
          enrollmentRecognitionRate: prepared.enrollmentRecognitionRate,
          programVersionLabel: prepared.programVersionLabel,
          scholarshipsEnabled: prepared.scholarshipsEnabled,
          deliveryModality: prepared.deliveryModality,
          authorizedInitialCarryover: 0,
          includeAuthorizedCarryover: true,
          normalizeSharedCosts: !historicalImport && candidate.startYear>=2027,
          alertPotentialDuplicates: true,
          appliedTemplateId: null,
          appliedTemplateVersion: null,
          notes: `Importado desde archivo local: ${analysis.fileName}. Confianza de reconocimiento: ${analysis.confidence} %.${pendingNote}${provenance}`,
          responsibleId: identity.userId,
        }),
      }));

      const detailPayload = {
        cohortName: prepared.cohortName,
        startYear: prepared.startYear,
        startSemester: prepared.startSemester,
        durationSemesters: prepared.durationSemesters,
        initialStudents: prepared.initialStudents,
        facultyOverheadRate: prepared.facultyOverheadRate,
        enrollmentRecognitionRate: prepared.enrollmentRecognitionRate,
        programVersionLabel: prepared.programVersionLabel,
        scholarshipsEnabled: prepared.scholarshipsEnabled,
        deliveryModality: prepared.deliveryModality,
        annualOverrides: prepared.annualOverrides,
        authorizedInitialCarryover: 0,
        includeAuthorizedCarryover: true,
        normalizeSharedCosts: !historicalImport && candidate.startYear>=2027,
        alertPotentialDuplicates: true,
        notes: `Importado desde ${analysis.fileName}. Revise los parámetros antes de enviar a V°B°.${pendingNote}${provenance}`,
        changeNote: `Importación controlada desde ${analysis.fileName}`,
        semesters: prepared.semesters.map((semester, position) => ({ ...semester, position })),
        discounts: prepared.discounts,
        externalIncome: prepared.externalIncome,
        items: prepared.items,
        sharedCourses: [],
      };

      let detailIssue = "";
      try {
        await responseBody(await fetch(`/api/budgets/${created.id}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(detailPayload),
        }));
      } catch (reason) {
        detailIssue = reason instanceof Error ? reason.message : "parte del detalle del archivo no pudo persistirse";
        // El presupuesto ya existe. Se conserva el Borrador y se intenta guardar sólo la estructura mínima segura.
        try {
          await responseBody(await fetch(`/api/budgets/${created.id}`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              cohortName: prepared.cohortName,
              startYear: prepared.startYear,
              startSemester: prepared.startSemester,
              durationSemesters: prepared.durationSemesters,
              initialStudents: prepared.initialStudents,
              notes: `Importación parcial desde ${analysis.fileName}.${pendingNote} Parte del detalle no pudo incorporarse automáticamente: ${detailIssue}.${provenance}`,
              changeNote: `Importación parcial con revisión requerida desde ${analysis.fileName}`,
              semesters: prepared.semesters.map((semester, position) => ({ ...semester, position })),
            }),
          }));
        } catch {
          // El POST inicial ya dejó un Borrador válido; no se elimina ni se informa falsamente que la importación completa falló.
        }
      }

      let memoValidationIssue = "";
      if (historicalImport) {
        if (!approvedFlows.length) {
          memoValidationIssue = "Falta reconocer los totales oficiales del memorándum.";
        } else if (!detailIssue) {
          try {
            const persisted = toBudget(await responseBody<ApiBudgetRecord>(await fetch(`/api/budgets/${created.id}`, { cache: "no-store" })));
            const model = calculateBudget(persisted, parameters).annualFlows.map((flow) => ({ year: flow.year, income: flow.totalIncome, costs: flow.totalExpenses, net: flow.netFlow }));
            const differences = reconcileAnnualSourceFlows(model, approvedFlows).filter((row) => !row.balanced || Math.round(row.incomeDifference ?? 0) !== 0 || Math.round(row.costDifference ?? 0) !== 0 || Math.round(row.netDifference ?? 0) !== 0);
            if (differences.length) memoValidationIssue = `La formulación aún no reproduce el memorándum en ${differences.map((row) => row.year).join(", ")}. Ajuste las partidas de origen y vuelva a verificar antes de aprobar.`;
          } catch {
            memoValidationIssue = "No se pudo verificar el presupuesto persistido contra los totales oficiales.";
          }
        }
      }
      await load();
      setSelectedId(created.id);
      embedded?.onImported();
      const baseMessage = pendingFields.length
        ? `Presupuesto importado como Borrador con información parcial. Se reconocieron ${analysis.recognized.length} variables. Pendiente de completar: ${pendingFields.join(", ")}.`
        : `Presupuesto importado como Borrador. Se reconocieron ${analysis.recognized.length} variables; revise el nuevo presupuesto antes de guardarlo o enviarlo a flujo de aprobación.`;
      showMessage((detailIssue
        ? `${baseMessage} El Borrador fue creado correctamente, aunque parte del detalle automático requiere revisión: ${detailIssue}.`
        : baseMessage) + (memoValidationIssue ? " " + memoValidationIssue : ""),
      detailIssue || pendingFields.length || memoValidationIssue ? "warning" : "info");
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : "No fue posible crear el presupuesto importado.";
      showMessage(
        detail === "Error interno."
          ? "No fue posible crear el Borrador inicial en D1. El análisis local se conserva y no se perdió información; vuelva a intentar la importación después de actualizar la aplicación."
          : detail,
        "error",
      );
    } finally {
      setImporting(false);
    }
  }

  const content=<>
    {!embedded&&<PageHeader eyebrow="Interoperabilidad" title="Importar y exportar" description="Importación local con reconocimiento de variables y exportaciones desde los presupuestos almacenados en D1." />}
    {message ? <div className={`notice ${messageTone}`}><p>{message}</p></div> : null}
    <div className={embedded?"":"dashboard-grid import-export-grid"}>
      <section className="panel import-budget-panel">
        <div className="panel-title"><div><h2>Importar presupuesto</h2><p>Seleccione un archivo local. El sistema lo analiza en el navegador, identifica variables presupuestarias y sólo crea un Borrador después de su confirmación.</p></div></div>
        <div className="upload-zone active-upload-zone">
          <strong>Reconocimiento inteligente de presupuesto</strong>
          <p>Formatos habilitados: .xlsx, .xlsm, .csv y .json. Se reconocen exportaciones del sistema y planillas externas mediante etiquetas como arancel, matrícula, estudiantes, docencia, staff, overhead, descuentos, ingresos y costos.</p>
          <label className="button secondary file-picker">{analyzing ? "Analizando…" : "Buscar archivo local"}<input type="file" accept=".xlsx,.xlsm,.csv,.json" disabled={analyzing || importing} onChange={(event) => void analyzeFile(event.target.files?.[0] ?? null)} /></label>
          <small>El archivo no se envía a D1 durante el análisis. Primero se muestra una vista previa de lo reconocido.</small>
        </div>

        {analysis ? <div className="import-analysis">
          <div className="summary-grid import-summary-grid">
            <div><span>Archivo</span><strong>{analysis.fileName}</strong></div>
            <div><span>Confianza</span><strong>{analysis.confidence} %</strong></div>
            <div><span>Variables</span><strong>{analysis.recognized.length}</strong></div>
            <div><span>Hojas leídas</span><strong>{analysis.sheetNames.length}</strong></div>
          </div>
          <div className="form-grid cols-3">
            <label>Programa destino<select disabled={!!embedded} value={importProgramId} onChange={(event) => setImportProgramId(event.target.value)}><option value="">Seleccione</option>{programs.map((program) => <option key={program.id} value={program.id}>{program.code} · {program.name}</option>)}</select><small>{analysis.programCode || analysis.programName ? `Detectado: ${analysis.programCode ?? ""} ${analysis.programName ?? ""}` : selectedImportProgram ? `Resuelto manualmente: ${selectedImportProgram.code} · ${selectedImportProgram.name}` : "No identificado automáticamente; seleccione manualmente."}</small></label>
            <label>Cohorte detectada<div className="input-like">{analysis.cohortName && !analysis.cohortName.includes("?") ? analysis.cohortName : `${analysis.startYear ?? "?"}-${analysis.startSemester ?? "?"}S`}</div></label>
            <label>Estudiantes iniciales<div className="input-like">{analysis.initialStudents ?? "No identificado"}</div></label>
          </div>
          <div className="form-grid cols-2">
            <label>Tipo de carga<select value={mode} onChange={e=>{setMode(e.target.value as "NEW"|"REVISION");setRevisionOf("");}}><option value="NEW">Nueva cohorte</option><option value="REVISION">Nueva revisión</option></select></label>
            {mode==="NEW"?<label>Nombre de apertura<input value={openingName} onChange={e=>setOpeningName(e.target.value)} placeholder="Ej. 2027-1S B"/></label>:<label>Cohorte de origen<select value={revisionOf} onChange={e=>setRevisionOf(e.target.value)}><option value="">Seleccione identidad existente</option>{budgets.filter(b=>b.program.id===importProgramId&&b.status!=="Reemplazado"&&b.cohortId).map(b=><option key={b.id} value={b.id}>{b.cohortName} · R{b.cohortRevision??1} · {b.status}</option>)}</select></label>}
          </div>
          <p>Centro actual preseleccionado como contexto: <strong>{embedded?.costCenter||selectedImportProgram?.costCenter||"Pendiente"}</strong>. No se atribuye a ejercicios históricos sin respaldo.</p>
          <h3>Centros de costo respaldados por ejercicio</h3>
          {[...new Set([...analysis.annualValues.map(a=>a.year),...(analysis.annualSourceFlows??[]).map(a=>a.year)])].sort((a,b)=>a-b).map(year=><div key={year} className="form-grid cols-2"><label>{year} · Centro histórico<input value={costCenters[year]?.code??""} placeholder={embedded?.costCenter??"Pendiente"} onChange={e=>setCostCenters(prev=>({...prev,[year]:{code:e.target.value,evidence:prev[year]?.evidence??""}}))}/></label><label>Referencia documental<input value={costCenters[year]?.evidence??""} onChange={e=>setCostCenters(prev=>({...prev,[year]:{code:prev[year]?.code??"",evidence:e.target.value}}))}/></label></div>)}
          <h3>Totales reconocidos del archivo</h3>
          {analysis.annualSourceFlows?.length?<div className="table-wrap"><table className="data-table"><thead><tr><th>Año</th><th>Ingresos</th><th>Gastos</th><th>Resultado</th></tr></thead><tbody>{analysis.annualSourceFlows.map(f=><tr key={f.year}><td>{f.year}</td>{[f.income,f.costs,f.net].map((v,i)=><td key={i}>{v==null?"No identificado":formatCLP(v)}</td>)}</tr>)}</tbody></table></div>:<p>El archivo no permitió reconocer totales completos; revise la vista previa y la conciliación antes de aprobar.</p>}
          <div className="notice info">
            <label><input type="checkbox" checked={historicalImport} onChange={(event) => setHistoricalImport(event.target.checked)} /> Importar presupuesto de continuidad / versión previamente aprobada</label>
            <p>Confirme la identidad académica y registre el antecedente de aprobación. El Excel se analiza como fuente presupuestaria; el memorándum se referencia para la conciliación, sin aprobar automáticamente el registro ni modificar el archivo original.</p>
          </div>
          {historicalImport && <div className="form-grid cols-3">
            <label>Año de inicio<input type="number" min={2000} max={2100} value={confirmedYear} onChange={(event) => setConfirmedYear(event.target.value)} /></label>
            <label>Semestre<select value={confirmedSemester} onChange={(event) => setConfirmedSemester(event.target.value as "1" | "2")}><option value="1">1S</option><option value="2">2S</option></select></label>
            <label>Versión académica<input value={confirmedVersion} maxLength={80} onChange={(event) => setConfirmedVersion(event.target.value)} /></label>
            <label>N.º memorándum aprobado<input value={memoNumber} maxLength={100} onChange={(event) => setMemoNumber(event.target.value)} /></label>
            <label>Fecha del memorándum<input type="date" value={memoDate} onChange={(event) => setMemoDate(event.target.value)} /></label>
            <label>Referencia o enlace al respaldo<input value={memoReference} maxLength={500} onChange={(event) => setMemoReference(event.target.value)} /></label>
          </div>}
          {historicalImport && <div className="notice info">
            <label>Tabla de flujo del memorándum aprobado<textarea rows={6} value={memoFlowText} onChange={(event) => setMemoFlowText(event.target.value)} placeholder={"Copie desde el PDF los años y las filas INGRESOS, TOTAL COSTOS y FLUJO DE CAJA NETO."} /></label>
            <p>El reconocimiento de texto es un control de conciliación, no una validación de firma ni una aprobación automática. Los valores faltantes deben revisarse antes de aprobar el presupuesto.</p>
            {memoFlowText.trim() && !approvedFlows.length && <p>No fue posible identificar una tabla inequívoca. Revise la estructura copiada.</p>}
            {!!reconciliation.length && <div className="table-wrap"><table className="data-table"><thead><tr><th>Año</th><th>Ingresos Excel</th><th>Ingresos VRAF</th><th>Costos Excel</th><th>Costos VRAF</th><th>Flujo Excel</th><th>Flujo VRAF</th><th>Diferencia flujo</th></tr></thead><tbody>{reconciliation.map((row) => <tr key={row.year}><th>{row.year}</th><td>{sourceMoney(row.excel?.income)}</td><td>{sourceMoney(row.approved?.income)}</td><td>{sourceMoney(row.excel?.costs)}</td><td>{sourceMoney(row.approved?.costs)}</td><td>{sourceMoney(row.excel?.net)}</td><td>{sourceMoney(row.approved?.net)}</td><td>{sourceMoney(row.netDifference)}</td></tr>)}</tbody></table></div>}
            {reconciliation.some((row) => !row.balanced) && <p>Advertencia: existen años sin respaldo completo o con diferencias aritméticas en los totales de origen.</p>}
          </div>}
          {historicalImport && <div className="notice info">
            <strong>Parámetros expresamente aprobados por la VRAF</strong>
            <p>Complete sólo lo que el memorándum establece. Un campo vacío conserva el dato de origen; un cero explícito lo sustituye. Los porcentajes se expresan de 0 a 100. No se crean partidas para cuadrar diferencias.</p>
            <div className="form-grid cols-3">
              <label>Estudiantes iniciales aprobados<input type="number" min={0} step={1} value={approvedInitialStudents} onChange={(event) => setApprovedInitialStudents(event.target.value)} placeholder="Conservar Excel" /></label>
              <label>Reconocimiento de matrícula (%)<input type="number" min={0} max={100} step="any" value={approvedEnrollmentRecognition} onChange={(event) => setApprovedEnrollmentRecognition(event.target.value)} placeholder="Conservar origen" /></label>
            </div>
            <div className="table-wrap"><table className="data-table"><thead><tr><th>Parámetro anual</th>{memoYears.map((year) => <th key={year}>{year}</th>)}</tr></thead><tbody>{approvedAnnualFields.map((field) => <tr key={field.key}><th>{field.label}</th>{memoYears.map((year) => { const key = year + ":" + field.key; return <td key={key}><input aria-label={field.label + " " + year} type="number" min={0} max={field.kind === "rate" ? 100 : undefined} step={field.kind === "rate" ? "any" : 1} placeholder="Sin cambio" value={annualMemoInput[key] ?? ""} onChange={(event) => setAnnualMemoInput((previous) => ({ ...previous, [key]: event.target.value }))} /></td>; })}</tr>)}</tbody></table></div>
            <div className="table-wrap"><table className="data-table"><thead><tr><th>Parámetro semestral</th>{memoPeriods.map((period) => <th key={period.year + "-" + period.semester}>{period.year}-{period.semester}S</th>)}</tr></thead><tbody>{approvedSemesterFields.map((field) => <tr key={field.key}><th>{field.label}</th>{memoPeriods.map((period) => { const key = period.year + "-" + period.semester + "S:" + field.key; return <td key={key}><input aria-label={field.label + " " + period.year + "-" + period.semester} type="number" min={0} max={field.key === "maintenanceScholarshipMonths" ? 6 : undefined} step={1} placeholder="Sin cambio" value={semesterMemoInput[key] ?? ""} onChange={(event) => setSemesterMemoInput((previous) => ({ ...previous, [key]: event.target.value }))} /></td>; })}</tr>)}</tbody></table></div>
          </div>}
          {analysis.inferences.length ? <div className="notice info"><strong>Datos inferidos automáticamente</strong><ul>{analysis.inferences.map((inference) => <li key={inference}>{inference}</li>)}</ul></div> : null}
          {importWarnings.length ? <div className="notice warning"><strong>Revisión requerida, pero la importación no se bloquea</strong><ul>{importWarnings.map((warning) => <li key={warning}>{warning}</li>)}</ul><p>Puede crear el presupuesto igualmente. Se guardará como <strong>Borrador</strong> y los datos no identificados quedarán señalados para completarlos posteriormente.</p></div> : <div className="notice success"><p>Los campos esenciales o resolubles fueron identificados. El presupuesto se crea como Borrador para revisión humana.</p></div>}
          {importPendingFields.length ? <div className="notice info"><strong>Pendientes que quedarán marcados en el Borrador</strong><p>{importPendingFields.join(" · ")}</p><small>Si no fueron detectados, el sistema utiliza valores provisionales técnicamente válidos para permitir la importación: 0 estudiantes, duración oficial del programa y 1S cuando corresponda.</small></div> : null}
          <div className="table-wrap import-preview-table"><table className="data-table"><thead><tr><th>Variable reconocida</th><th>Periodo</th><th>Valor</th><th>Origen</th></tr></thead><tbody>{analysis.recognized.slice(0, 120).map((item, index) => <tr key={`${item.field}-${item.period}-${index}`}><td>{item.field}</td><td>{item.period}</td><td>{item.value}</td><td>{item.source}</td></tr>)}</tbody></table></div>
          {analysis.recognized.length > 120 ? <p className="muted">Se muestran las primeras 120 variables de {analysis.recognized.length} reconocidas.</p> : null}
          <div className="workspace-actions"><button className="button primary" type="button" disabled={importing || !importProgramId || !identity} onClick={() => void persistImportedBudget()}>{importing ? "Creando borrador…" : importPendingFields.length ? "Importar como borrador con pendientes" : "Crear presupuesto importado"}</button><button className="button secondary" type="button" disabled={importing} onClick={() => { setAnalysis(null); setImportProgramId(""); setHistoricalImport(false); setConfirmedYear(""); setConfirmedSemester("1"); setConfirmedVersion(""); setMemoNumber(""); setMemoDate(""); setMemoReference(""); setMemoFlowText(""); setAnnualMemoInput({}); setSemesterMemoInput({}); setApprovedEnrollmentRecognition(""); setApprovedInitialStudents(""); showMessage(""); }}>Descartar análisis</button></div>
        </div> : null}

        <div className="notice info"><strong>Reconocimiento adaptable</strong><p>El motor usa nombres y estructura de las hojas, no una única posición fija de celdas. El presupuesto de ejemplo que usted suba servirá para ampliar los alias y reglas específicas sin cambiar este flujo de importación.</p></div>
      </section>

      {!embedded&&<section className="panel">
        <div className="panel-title"><div><h2>Exportaciones</h2><p>Seleccione un presupuesto para exportar su flujo individual o auditoría.</p></div></div>
        <label>Presupuesto<select value={selectedId} disabled={loading || !budgets.length} onChange={(event) => setSelectedId(event.target.value)}><option value="">Seleccione</option>{budgets.map((budget) => <option key={budget.id} value={budget.id}>{budget.program.code} · {budget.cohortName} · Versión {budget.programVersionLabel} · R{budget.version}</option>)}</select></label>
        <div className="notice info"><strong>Sincronizar oferta 2027 con Dashboard de Matrícula</strong><p>Descarga un JSON de intercambio desde presupuestos reales D1: punto de equilibrio financiero, arancel total por cohorte, meta de arancel neto de descuentos, matrícula inicial y advertencias. No incluye RUT ni registros individuales. En el dashboard, use «Importar presupuestos 2027» para revisar y confirmar los programas.</p><div className="workspace-actions"><button type="button" className="button primary" disabled={loading || !budgets.length} onClick={exportDashboardOffer2027}>Exportar oferta 2027 para dashboard</button></div></div>
        <div className="export-list enabled-exports">
          <button type="button" disabled={!selected || !result} onClick={() => selected && result && void runExport(() => downloadBudgetXlsx(selected, result, parameters), "Flujo individual exportado a Excel.")}><span><strong>Flujo individual</strong><small>Excel (.xlsx) con flujo y parámetros completos</small></span><span>Exportar XLSX</span></button>
          <button type="button" disabled={!selected || !result} onClick={() => selected && result && void runExport(() => downloadBudgetPdf(selected, result, parameters, budgets), "Reporte de viabilidad exportado a PDF.")}><span><strong>Reporte de viabilidad</strong><small>PDF con portada institucional, flujo, análisis financiero y parámetros</small></span><span>Exportar PDF</span></button>
          <button type="button" disabled={!selected || !result} onClick={() => selected && result && void runExport(() => downloadBudgetMemorandum(selected, result, parameters), "Memorándum institucional generado.")}><span><strong>Memorándum presupuestario</strong><small>DOCX institucional con antecedentes, principales supuestos, flujo y resultado financiero</small></span><span>Descargar memorándum</span></button>
          <button type="button" disabled={!institutional?.rows.length} onClick={() => institutional && void runExport(() => downloadConsolidationXlsx(institutional), "Consolidado institucional aprobado exportado a Excel.")}><span><strong>Consolidado institucional aprobado</strong><small>Incluye únicamente presupuestos aprobados</small></span><span>Exportar XLSX</span></button>
          <button type="button" disabled={!institutional?.rows.length} onClick={() => institutional && void runExport(() => downloadConsolidationCsv(institutional), "Consolidado institucional aprobado exportado a CSV.")}><span><strong>Consolidado institucional · datos</strong><small>CSV por año para análisis complementario</small></span><span>Exportar CSV</span></button>
          <button type="button" disabled={!selected} onClick={() => selected && void runExport(() => downloadAuditCsv(selected), "Detalle de auditoría exportado a CSV.")}><span><strong>Detalle de auditoría</strong><small>CSV de revisiones y cambios de flujo</small></span><span>Exportar CSV</span></button>
        </div>
      </section>}
    </div>
  </>;
  return embedded?content:<AppShell>{content}</AppShell>;
}
