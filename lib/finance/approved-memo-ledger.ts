export const MAX_MEMO_JSON_BYTES = 24_000;
export type CarryBasis = "INCLUIDO" | "EXCLUIDO" | "NO_INFORMADO";
export const STAFF = [
  ["direction", "Dirección del programa"],
  ["assistance", "Asistencia de Dirección"],
  ["tutoring", "Tutoría académica / Canvas"],
] as const;
export type StaffKey = (typeof STAFF)[number][0];
export type MemoDetail = {
  central: number;
  faculty: number;
  staff: Record<StaffKey, { amount: number | null; shared: boolean; note: string }>;
};
export type MemoFlow = {
  period: string;
  incomeAsPrinted: number;
  expensesAsPrinted: number;
  netAsPrinted: number;
  openingBalance: number | null;
  carryBasis: CarryBasis;
  centralOverheadOutsideExpenses: number;
  facultyOverheadOutsideExpenses: number;
  detail?: MemoDetail;
};
export const MEMO_PARAMETERS = {
  TEACHING_HOURLY: "Valor hora docente",
  ENROLLMENT_PER_STUDENT: "Matrícula por estudiante",
  ENROLLMENT_GROSS: "Matrícula informada en el flujo",
  ENROLLMENT_RECOGNIZED: "Ingreso por matrícula reconocido",
  TUITION_PER_STUDENT: "Arancel anual por estudiante",
  PROJECTED_STUDENTS: "Estudiantes proyectados",
  BAD_DEBT: "Incobrables",
  CENTRAL_OVERHEAD: "Overhead central",
  FACULTY_OVERHEAD: "Overhead facultad",
  DIRECTION: "Dirección del programa",
  ASSISTANCE: "Asistencia de Dirección",
  TUTORING: "Tutoría académica",
  TECHNICAL_SUPPORT: "Apoyo técnico de laboratorio",
  THESIS_PER_STUDENT: "Honorario de tesis por estudiante",
  MAINTENANCE_MONTHLY: "Manutención mensual por estudiante",
  MAINTENANCE_INSTALLMENTS: "Cuotas de manutención",
} as const;
export type MemoParameterCode = keyof typeof MEMO_PARAMETERS;
export type MemoParameter = { code: MemoParameterCode; year: number | null; amount: number; evidence: string };
export function memoParameterUnit(code: MemoParameterCode): "CLP" | "PERCENT_BP" | "COUNT" {
  if (code === "BAD_DEBT" || code === "CENTRAL_OVERHEAD" || code === "FACULTY_OVERHEAD") return "PERCENT_BP";
  if (code === "PROJECTED_STUDENTS" || code === "MAINTENANCE_INSTALLMENTS") return "COUNT";
  return "CLP";
}
export type MemoSnapshot = {
  programCode: string;
  programName: string;
  startYear: number;
  startSemester: 1 | 2;
  academicVersion: string;
  memoReference: string;
  memoDate: string;
  sourceFile: string;
  sourceHash: string;
  initialStudents: number | null;
  notes: string;
  flows: MemoFlow[];
  parameters?: MemoParameter[];
};
export type StoredMemo = { snapshot: MemoSnapshot; programName: string; costCenter: string | null };
type RecordObject = Record<string, unknown>;

function asRecord(value: unknown, field: string): RecordObject {
  if (value == null || typeof value !== "object" || Array.isArray(value)) throw new Error(field + " inválido.");
  return value as RecordObject;
}
function label(value: unknown, field: string, max: number, min = 1) {
  if (typeof value !== "string" || value.trim().length < min || value.trim().length > max || /[\u0000-\u001f]/.test(value)) {
    throw new Error(field + " inválido.");
  }
  return value.trim();
}
function integer(value: unknown, field: string, min: number, max: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw new Error(field + " inválido.");
  return value;
}
const LIMIT = 100_000_000_000;
function money(value: unknown, field: string, min = -LIMIT) {
  return integer(value, field, min, LIMIT);
}
export const normalizeProgramName = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function parseMemoSnapshot(value: unknown): MemoSnapshot {
  const p = asRecord(value, "Registro");
  const programCode = label(p.programCode, "Programa", 30).toUpperCase();
  if (!/^[A-Z0-9-]+$/.test(programCode)) throw new Error("Código de programa inválido.");
  const programName = label(p.programName, "Nombre oficial del programa", 240, 4);
  const startYear = integer(p.startYear, "Año de inicio", 2000, 2100);
  const startSemester = integer(p.startSemester, "Semestre de inicio", 1, 2) as 1 | 2;
  const academicVersion = label(p.academicVersion, "Versión académica", 40).toUpperCase().replace(/^0+(?=\d)/, "");
  if (!/^\d+(?:[A-Z0-9.-]*)$/.test(academicVersion)) throw new Error("Use la versión académica exacta indicada en el memo.");
  const memoReference = label(p.memoReference, "Número de memo y año", 40);
  if (!/^\d{1,8}\/20\d{2}$/.test(memoReference)) throw new Error("Indique el número y año del memo en formato 47/2026.");
  const memoDate = label(p.memoDate, "Fecha del memo", 10);
  const date = new Date(memoDate + "T00:00:00Z");
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(memoDate) || !Number.isFinite(date.valueOf()) ||
      date.toISOString().slice(0, 10) !== memoDate || memoReference.split("/")[1] !== memoDate.slice(0,4)) throw new Error("Fecha del memo inválida o inconsistente.");
  const sourceFile = label(p.sourceFile, "Nombre del respaldo", 250);
  if (!/\.pdf$/i.test(sourceFile) || /[\\/]/.test(sourceFile)) throw new Error("Indique solamente el nombre del PDF original.");
  const sourceHash = label(p.sourceHash, "Huella SHA-256", 64).toLowerCase();
  if (!/^[a-f\d]{64}$/.test(sourceHash)) throw new Error("Huella SHA-256 inválida.");
  const initialStudents = p.initialStudents === null ? null : integer(p.initialStudents, "Matrícula inicial", 0, 10000);
  const notes = label(p.notes ?? "", "Nota documental", 900, 0);
  if (!Array.isArray(p.flows) || p.flows.length === 0 || p.flows.length > 12) throw new Error("Informe entre uno y doce períodos.");
  const years = new Set<string>();
  const flows = p.flows.map((item): MemoFlow => {
    const f = asRecord(item, "Período");
    const period = label(f.period, "Período contable", 7).toUpperCase();
    if (!/^20\d{2}(?:-[12]S)?$/.test(period) || Number(period.slice(0, 4)) < startYear) throw new Error("Período inválido o anterior al ingreso.");
    if (years.has(period.slice(0,4))) throw new Error("Hay más de un importe para el mismo ejercicio; verifique que no se superpongan.");
    years.add(period.slice(0,4));
    const incomeAsPrinted = money(f.incomeAsPrinted, period + " ingresos");
    const expensesAsPrinted = money(f.expensesAsPrinted, period + " egresos", 0);
    const netAsPrinted = money(f.netAsPrinted, period + " flujo");
    const openingBalance = f.openingBalance === null ? null : money(f.openingBalance, period + " saldo anterior");
    const carryBasis = f.carryBasis;
    if (carryBasis !== "INCLUIDO" && carryBasis !== "EXCLUIDO" && carryBasis !== "NO_INFORMADO") throw new Error("Indique la base del saldo anterior.");
    if ((carryBasis === "NO_INFORMADO") !== (openingBalance === null)) throw new Error("El saldo anterior y su tratamiento son inconsistentes.");
    const centralOverheadOutsideExpenses = money(f.centralOverheadOutsideExpenses ?? 0, period + " overhead central separado", 0);
    const facultyOverheadOutsideExpenses = money(f.facultyOverheadOutsideExpenses ?? 0, period + " overhead facultad separado", 0);
    if (Math.abs(incomeAsPrinted-expensesAsPrinted-centralOverheadOutsideExpenses-facultyOverheadOutsideExpenses-netAsPrinted) > 1) {
      throw new Error("Las cifras impresas de " + period + " no concilian. No se guardó el registro.");
    }
    let detail: MemoDetail | undefined;
    if (f.detail !== undefined) {
      const d = asRecord(f.detail, "Desglose");
      const central = money(d.central, "Overhead central del memo", 0);
      const faculty = money(d.faculty, "Overhead facultad del memo", 0);
      if (central < centralOverheadOutsideExpenses || faculty < facultyOverheadOutsideExpenses)
        throw new Error("El desglose no puede omitir el overhead declarado por separado.");
      const rawStaff = asRecord(d.staff, "Partidas de personal");
      const staff = {} as MemoDetail["staff"];
      for (const [key, name] of STAFF) {
        const raw = asRecord(rawStaff[key], name);
        const amount = raw.amount === null ? null : money(raw.amount, name, 0);
        const shared = raw.shared;
        if (typeof shared !== "boolean" || (shared && amount === null)) throw new Error("Prorrateo sin monto cotejado: " + name + ".");
        staff[key] = { amount, shared, note: label(raw.note, "Evidencia de " + name, 350) };
      }
      if (central + faculty + STAFF.reduce((sum, [key]) => sum + (staff[key].amount ?? 0), 0) >
          expensesAsPrinted + centralOverheadOutsideExpenses + facultyOverheadOutsideExpenses)
        throw new Error("El desglose supera los egresos del memo.");
      detail = { central, faculty, staff };
    }
    return { period, incomeAsPrinted, expensesAsPrinted, netAsPrinted, openingBalance, carryBasis, centralOverheadOutsideExpenses, facultyOverheadOutsideExpenses, ...(detail ? { detail } : {}) };
  }).sort((a,b)=>a.period.localeCompare(b.period));
  let parameters: MemoParameter[] | undefined;
  if (p.parameters !== undefined) {
    if (!Array.isArray(p.parameters) || p.parameters.length < 1 || p.parameters.length > 80) throw new Error("Parámetros del memo inválidos.");
    const seen = new Set<string>();
    parameters = p.parameters.map(value => {
      const row = asRecord(value, "Parámetro del memo");
      if (typeof row.code !== "string" || !Object.hasOwn(MEMO_PARAMETERS, row.code))
        throw new Error("Parámetro del memo no reconocido.");
      const code = row.code as MemoParameterCode;
      const year = row.year === null ? null : integer(row.year, "Año del parámetro", startYear, 2099);
      if (year !== null && !years.has(String(year))) throw new Error("Año del parámetro no informado en el flujo del memo.");
      const key = `${code}:${year ?? "GENERAL"}`;
      if (seen.has(key)) throw new Error("Parámetro repetido para el mismo ejercicio.");
      seen.add(key);
      const maximum = memoParameterUnit(code) === "CLP" ? LIMIT : 10_000;
      const amount = integer(row.amount, MEMO_PARAMETERS[code], 0, maximum);
      return { code, year, amount, evidence: label(row.evidence, "Evidencia del parámetro", 350) };
    }).sort((a, b) => (a.year ?? 0) - (b.year ?? 0) || a.code.localeCompare(b.code));
  }
  return { programCode, programName, startYear, startSemester, academicVersion, memoReference, memoDate, sourceFile, sourceHash, initialStudents, notes, flows, ...(parameters ? { parameters } : {}) };
}

export function operatingAmounts(flow: MemoFlow): { income: number; expenses: number; net: number } | null {
  if (flow.carryBasis === "NO_INFORMADO") return null;
  if (flow.openingBalance === null) return null;
  const prior = flow.carryBasis === "INCLUIDO" ? flow.openingBalance : 0;
  return { income: flow.incomeAsPrinted - prior, expenses: flow.expensesAsPrinted + flow.centralOverheadOutsideExpenses + flow.facultyOverheadOutsideExpenses, net: flow.netAsPrinted - prior };
}

/** A supplement may append missing evidence but may never change any recorded amount or detail. */
export function canAddMemoDetail(prior: MemoSnapshot, proposed: MemoSnapshot) {
  const strip = (snapshot: MemoSnapshot) => {
    const { parameters, ...original } = snapshot;
    void parameters;
    return { ...original, flows: snapshot.flows.map(flow => {
    const { detail, ...original } = flow;
    void detail;
    return original;
  }) };
  };
  const parameterKey = (row: MemoParameter) => `${row.code}:${row.year}`;
  const proposedParameters = new Map((proposed.parameters ?? []).map(row => [parameterKey(row), row]));
  return JSON.stringify(strip(prior)) === JSON.stringify(strip(proposed)) &&
    prior.flows.every((flow, index) => !flow.detail ||
      JSON.stringify(flow.detail) === JSON.stringify(proposed.flows[index]?.detail)) &&
    (prior.parameters ?? []).every(row =>
      JSON.stringify(row) === JSON.stringify(proposedParameters.get(parameterKey(row)))) &&
    (proposed.flows.some((flow, index) => flow.detail && !prior.flows[index]?.detail) ||
      (proposed.parameters?.length ?? 0) > (prior.parameters?.length ?? 0));
}
