import { readdir, readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

const root = process.cwd();
const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const failures = [];
const warnings = [];

function fail(message) {
  failures.push(message);
}

function warn(message) {
  warnings.push(message);
}

if (packageJson.scripts?.build !== "next build") {
  fail('El script "build" debe ser exactamente "next build" para evitar recursión con OpenNext.');
}

const cloudflareBuild = packageJson.scripts?.["build:cloudflare"] ?? "";
if (!cloudflareBuild.includes("opennextjs-cloudflare build")) {
  fail('El script "build:cloudflare" debe ejecutar "opennextjs-cloudflare build".');
}
if (!cloudflareBuild.includes("typecheck") && !cloudflareBuild.includes("quality:cloudflare")) {
  fail('El build de Cloudflare debe ejecutar el chequeo TypeScript antes de OpenNext.');
}
if (/npm run build:cloudflare/.test(packageJson.scripts?.build ?? "")) {
  fail('El script "build" no puede volver a llamar a "build:cloudflare".');
}

if ((packageJson.scripts?.["db:generate"] ?? "").includes("--no-engine")) {
  fail('El script "db:generate" no debe usar --no-engine con Prisma + D1 + OpenNext.');
}

async function sourceFiles(directory) {
  const output = [];
  for (const entry of await readdir(directory)) {
    const absolute = path.join(directory, entry);
    const info = await stat(absolute);
    if (info.isDirectory()) {
      if (!["node_modules", ".next", ".open-next", "demo"].includes(entry)) {
        output.push(...await sourceFiles(absolute));
      }
    } else if (/\.(ts|tsx|mjs)$/.test(entry)) {
      output.push(absolute);
    }
  }
  return output;
}

const auditedRoots = ["app", "components", "features", "lib"].map((directory) => path.join(root, directory));
const auditedFiles = (await Promise.all(auditedRoots.map(sourceFiles))).flat();

for (const file of auditedFiles) {
  const relative = path.relative(root, file);
  const content = await readFile(file, "utf8");

  if (/\bD1Value\b/.test(content)) {
    fail(`${relative}: use D1BindValue o un tipo explícito; D1Value no está disponible globalmente.`);
  }
  if (/experimental\s*:\s*\{[\s\S]*typedRoutes/.test(content)) {
    fail(`${relative}: typedRoutes debe configurarse en el nivel superior de next.config.ts.`);
  }
  if (/response\.json\(\)[\s\S]{0,180}\bbody\.error\b/.test(content)) {
    fail(`${relative}: valide el resultado unknown de response.json() antes de leer body.error.`);
  }
  if (/return\s+await\s+response\.json\(\)\.catch/.test(content)) {
    fail(`${relative}: no devuelva response.json() directamente desde una función tipada; capture como unknown y aplique un type guard.`);
  }
  if (/config\s*:\s*\{\s*\.\.\.\([^)]*config\s+as\s+object\)/.test(content)) {
    fail(`${relative}: no expanda configuraciones union mediante "as object"; use un helper tipado.`);
  }
  if (/as\s+BudgetTemplateConfig/.test(content) && !/as\s+unknown\s+as\s+BudgetTemplateConfig/.test(content)) {
    warn(`${relative}: revise casts directos a BudgetTemplateConfig; pueden ocultar incompatibilidades de union.`);
  }
}

const loginPageSource = await readFile(path.join(root, "app/login/page.tsx"), "utf8");
if (!loginPageSource.includes("function isLoginResponseBody")) {
  fail("app/login/page.tsx: falta el type guard isLoginResponseBody; el repositorio parece conservar una versión antigua del login.");
}
if (!loginPageSource.includes("const parsed: unknown = await response.json()")) {
  fail("app/login/page.tsx: la respuesta JSON del login debe capturarse primero como unknown y validarse.");
}

const wrangler = JSON.parse(await readFile(path.join(root, "wrangler.jsonc"), "utf8"));
const d1 = wrangler.d1_databases?.find((binding) => binding.binding === "DB");
if (!d1) fail("wrangler.jsonc: falta el binding D1 DB.");
if (d1 && d1.migrations_dir !== "migrations") {
  fail('wrangler.jsonc: migrations_dir debe ser "migrations".');
}
if (d1 && (!d1.database_id || /REEMPLAZAR|PLACEHOLDER/i.test(d1.database_id))) {
  if (process.env.ALLOW_CONFIGURATION_PLACEHOLDERS === "1") {
    warn("wrangler.jsonc: database_id aún es un marcador de configuración.");
  } else {
    fail("wrangler.jsonc: reemplace database_id por el ID real de Cloudflare D1.");
  }
}

for (const variable of [
  "CLOUDFLARE_ACCESS_TEAM_DOMAIN",
  "CLOUDFLARE_ACCESS_AUD",
  "BOOTSTRAP_ADMIN_EMAIL",
]) {
  const value = wrangler.vars?.[variable];
  if (!value || /REEMPLAZAR|PLACEHOLDER/i.test(value)) {
    warn(`wrangler.jsonc: ${variable} aún no tiene un valor productivo.`);
  }
}



// Controles funcionales v10: evitar regresiones hacia datos demo o roles incompletos.
const programPage = await readFile(path.join(root, "app/programas/page.tsx"), "utf8");
if (/import\s*\{[^}]*\bprograms\b[^}]*\}\s*from\s*["']@\/lib\/demo-data["']/.test(programPage)) {
  fail("app/programas/page.tsx: el maestro de programas no puede depender del catálogo demo.");
}
if (!programPage.includes("Aplicar filtros") || !programPage.includes("Modificar programa")) {
  fail("app/programas/page.tsx: faltan controles funcionales de filtro o modificación.");
}
for (const source of ["PLANTILLA_DOCTORADO", "PLANTILLA_MAGISTER_ACADEMICO", "PLANTILLA_MAGISTER_PROFESIONAL"]) {
  if (!programPage.includes(source)) fail(`app/programas/page.tsx: falta la fuente de arancel ${source}.`);
}

for (const relative of ["app/consolidado/page.tsx", "app/importar-exportar/page.tsx", "app/versiones/page.tsx"]) {
  const content = await readFile(path.join(root, relative), "utf8");
  if (/\bdemoBudgets?\b/.test(content)) fail(`${relative}: no debe exportar, consolidar ni comparar usando presupuestos demo.`);
}

const adminRoute = await readFile(path.join(root, "app/api/admin/users/route.ts"), "utf8");
for (const role of ["ADMIN", "CREADOR", "LECTOR", "GESTOR", "VISTO_BUENO", "APROBADOR"]) {
  if (!adminRoute.includes(`"${role}"`)) fail(`app/api/admin/users/route.ts: falta el rol ${role}.`);
}

const tuitionRoute = await readFile(path.join(root, "app/api/programs/[programId]/tuition/route.ts"), "utf8");
if (!tuitionRoute.includes("PLANTILLA_MAGISTER_ACADEMICO") || !tuitionRoute.includes("PLANTILLA_MAGISTER_PROFESIONAL")) {
  fail("La API de aranceles debe aceptar plantillas doctoral, magíster académico y magíster profesional.");
}

const budgetWorkspace = await readFile(path.join(root, "features/budgets/components/BudgetWorkspace.tsx"), "utf8");
for (const heading of ["Estudiantes y graduación", "Horas docentes de reemplazo", "Becas"]) {
  if (!budgetWorkspace.includes(heading)) fail(`BudgetWorkspace: falta la sección separada “${heading}”.`);
}
if (!budgetWorkspace.includes("Horas docentes presenciales") && !budgetWorkspace.includes("Horas docentes sincrónicas")) {
  fail("BudgetWorkspace: falta la sección de carga docente según modalidad.");
}

// Barreras adicionales v10 para las fallas reportadas en producción.
const dashboardPage = await readFile(path.join(root, "app/page.tsx"), "utf8");
if (/\bdemoBudgets?\b/.test(dashboardPage)) {
  fail("app/page.tsx: el panel principal no debe depender de presupuestos demo.");
}

const programsPostRoute = await readFile(path.join(root, "app/api/programs/route.ts"), "utf8");
if (!programsPostRoute.includes("annualTuitions") || !programsPostRoute.includes("runD1Batch")) {
  fail("app/api/programs/route.ts: el alta de programas debe guardar programa, aranceles y auditoría de forma atómica.");
}

const parametersPage = await readFile(path.join(root, "app/parametros/page.tsx"), "utf8");
const parametersRoute = await readFile(path.join(root, "app/api/parameters/route.ts"), "utf8");
if (!parametersPage.includes("Guardar parámetros") || !parametersPage.includes("/api/parameters")) {
  fail("app/parametros/page.tsx: los parámetros generales deben poder guardarse en D1.");
}
if (!parametersRoute.includes("export async function PUT") || !parametersRoute.includes("runD1Batch")) {
  fail("app/api/parameters/route.ts: falta persistencia atómica de parámetros generales.");
}

const versionsPage = await readFile(path.join(root, "app/versiones/page.tsx"), "utf8");
if (!versionsPage.includes("Comparar versiones") || !versionsPage.includes("Revisión interna base") || !versionsPage.includes("Revisión interna a comparar")) {
  fail("app/versiones/page.tsx: la comparación debe permitir seleccionar dos versiones y ejecutar la comparación.");
}

const exportDownload = await readFile(path.join(root, "lib/export/download.ts"), "utf8");
for (const exportFunction of ["downloadBudgetXlsx", "downloadBudgetPdf", "downloadConsolidationXlsx"]) {
  const pattern = new RegExp(`export\\s+(?:async\\s+)?function\\s+${exportFunction}\\b`);
  if (!pattern.test(exportDownload)) {
    fail(`lib/export/download.ts: falta la exportación funcional ${exportFunction}.`);
  }
}

const adminMigration = await readFile(path.join(root, "migrations/0003_functional_improvements.sql"), "utf8");
for (const marker of ["'ADMIN'", "'CREADOR'", "'LECTOR'", 'CREATE TABLE IF NOT EXISTS "UserSession"', 'ADD COLUMN "passwordHash"']) {
  if (!adminMigration.includes(marker)) fail(`0003_functional_improvements.sql: falta ${marker}.`);
}

const adminAccess = await readFile(path.join(root, "lib/auth/api-access.ts"), "utf8");
if (!adminAccess.includes("Antonio Gutiérrez") || !adminAccess.includes("BOOTSTRAP_ADMIN_EMAIL") || !adminAccess.includes("BOOTSTRAP_ADMIN_PASSWORD")) {
  fail("lib/auth/api-access.ts: falta el aprovisionamiento seguro del administrador inicial Antonio Gutiérrez.");
}


const passwordSource = await readFile(path.join(root, "lib/auth/password.ts"), "utf8");
if (!passwordSource.includes("100_000") || passwordSource.includes("120_000")) {
  fail("lib/auth/password.ts: PBKDF2 debe respetar el máximo efectivo de 100.000 iteraciones del runtime de Cloudflare usado por este proyecto.");
}
const v108Migration = await readFile(path.join(root, "migrations/0004_budget_professional_parameters.sql"), "utf8");
for (const marker of ['CREATE TABLE "BudgetAnnualOverride"', '"programVersionLabel"', '"scholarshipsEnabled"']) {
  if (!v108Migration.includes(marker)) fail(`0004_budget_professional_parameters.sql: falta ${marker}.`);
}
const adaptiveCashflowPanel = await readFile(path.join(root, "features/budgets/components/AdaptiveCashflowPanel.tsx"), "utf8");
const cashflowRowDefinitions = await readFile(path.join(root, "lib/finance/cashflow-rows.ts"), "utf8");
if (!adaptiveCashflowPanel.includes('from "@/lib/finance/cashflow-rows"') ||
    !adaptiveCashflowPanel.includes("rows:incomeRows.filter(visible)") ||
    !adaptiveCashflowPanel.includes("rows:costRows.filter(visible)")) {
  fail("AdaptiveCashflowPanel.tsx: las partidas compartidas deben seguir visibles en el flujo original.");
}
const budgetWorkspaceV108 = [budgetWorkspace, adaptiveCashflowPanel, cashflowRowDefinitions].join("\n");
for (const marker of [
  "Versión del programa / plan",
  "Revisión interna",
  "Staff comprometido/prorrateable y overhead",
  "Matrícula bruta",
  "INGRESOS TOTAL",
  "Valores hora según modalidad",
  "Guía de tesis por graduando",
  "Habilitar becas",
  "otra(s) versión(es) aprobada(s)",
  "PercentCell",
]) {
  if (!budgetWorkspaceV108.includes(marker)) fail(`BudgetWorkspace.tsx: falta la mejora v10.8 ${marker}.`);
}

const v109Migration = await readFile(path.join(root, "migrations/0005_cashflow_costs_and_annual_tuition.sql"), "utf8");
for (const marker of ['ADD COLUMN "annualTuition"', 'ProgramAnnualTuition']) {
  if (!v109Migration.includes(marker)) fail(`0005_cashflow_costs_and_annual_tuition.sql: falta ${marker}.`);
}
for (const marker of [
  '"Alimentos y bebidas"',
  'Arancel anual',
  'Matrícula bruta',
  'Gastos operacionales / Bienes y servicios',
  'Otros costos y gastos',
]) {
  if (!budgetWorkspaceV108.includes(marker)) fail(`BudgetWorkspace.tsx: falta la mejora v10.9 ${marker}.`);
}
for (const forbidden of ['label="Matrícula neta"']) {
  if (budgetWorkspaceV108.includes(forbidden)) fail(`BudgetWorkspace.tsx: v10.9 no debe mostrar ${forbidden} en el flujo.`);
}

const engineV108 = `${await readFile(path.join(root, "lib/calculations/budget-engine.ts"), "utf8")}
${await readFile(path.join(root, "lib/finance/revenue-engine.ts"), "utf8")}
${await readFile(path.join(root, "lib/finance/cost-engine.ts"), "utf8")}
${await readFile(path.join(root, "lib/calculations/billing.ts"), "utf8")}`;
for (const marker of [
  'item.periodicity === "Anual"',
  "const totalIncome = netTuitionIncome + recognizedEnrollmentFee + externalIncome + institutionalFinancing + otherIncome",
  "const overheadBase = Math.max(0, revenue.grossTuition - revenue.discounts - revenue.badDebt)",
  "budget.scholarshipsEnabled",
  "directionAllocationRate",
  "annualEnrollmentFee",
  "annualTuition",
  "foodBeverages",
]) {
  if (!engineV108.includes(marker)) fail(`budget-engine.ts: falta la regla v10.8 ${marker}.`);
}

const v110Migration = await readFile(path.join(root, "migrations/0006_repair_annual_tuition_and_enrollment_rules.sql"), "utf8");
if (!v110Migration.includes('WHERE COALESCE("annualTuition", 0) <= 0')) {
  fail("0006_repair_annual_tuition_and_enrollment_rules.sql: falta reparación defensiva de aranceles en cero.");
}
for (const marker of [
  '"Alimentos y bebidas"',
  'Matrícula bruta',
  'EditableCostFlowRow',
  'ManualCostRows',
  'Otros honorarios no académicos',
  'HONORARIOS NO ACADÉMICOS (SUBTOTAL)',
  'FUNCTIONAL_RELEASE = "v12.1.2"',
]) {
  if (!budgetWorkspaceV108.includes(marker)) fail(`BudgetWorkspace.tsx: falta la mejora v10.11 ${marker}.`);
}
for (const forbidden of [
  'label="Matrícula neta"',
  'Matrícula anual (informativa, descuentos aplicados)',
  'Honorarios académicos adicionales',
  'Detalle de costos y gastos registrados',
]) {
  if (budgetWorkspaceV108.includes(forbidden)) fail(`BudgetWorkspace.tsx: v10.11 no debe contener ${forbidden}.`);
}
if (!engineV108.includes('discount.target === "ENROLLMENT"') || !engineV108.includes("const enrollmentDiscounts = sum(")) {
  fail("budget-engine.ts: v11.1.0 debe aplicar descuentos de matrícula sólo cuando el descuento declare target ENROLLMENT.");
}
if (!engineV108.includes("annualTuition: storedTuition > 0 ? storedTuition : fallback.annualTuition")) {
  fail("budget-engine.ts: falta recuperación de arancel anual cuando un override histórico está en 0.");
}
const appShellV110 = await readFile(path.join(root, "components/AppShell.tsx"), "utf8");
if (!appShellV110.includes("v12.1.2") || !appShellV110.includes("2.1.2-d1-web")) {
  fail("AppShell.tsx: debe mostrar la versión funcional v12.1.2 para detectar despliegues parciales o antiguos.");
}
const v111Migration = await readFile(path.join(root, "migrations/0007_cashflow_editable_staff_and_costs.sql"), "utf8");
for (const marker of ["annualOtherNonAcademicHonoraria", "annualOperational", "annualFoodBeverages", "Otros honorarios no académicos"]) {
  if (!v111Migration.includes(marker)) fail(`0007_cashflow_editable_staff_and_costs.sql: falta ${marker}.`);
}
if (!engineV108.includes("const nonAcademicHonoraria = direction + assistance + otherNonAcademicHonoraria")) {
  fail("budget-engine.ts: honorarios no académicos debe ser subtotal de dirección, asistencia y otros honorarios.");
}
if (engineV108.includes("manualAcademicHonoraria")) {
  fail("budget-engine.ts: no debe existir honorarios académicos adicionales en el flujo v10.11.");
}

for (const marker of [
  'label="Gastos operacionales / Bienes y servicios"',
  'label="Software y licencias"',
  'label="Difusión"',
  'label="Congresos y pasantías"',
  'label="Libros y publicaciones"',
  'label="Pasajes y fletes"',
  'label="Viáticos"',
  'label="Alimentos y bebidas"',
  'label="Otros costos y gastos"',
]) {
  if (!budgetWorkspaceV108.includes(marker)) fail(`BudgetWorkspace.tsx: falta categoría editable v10.11 ${marker}.`);
}

const reportModelV111 = await readFile(path.join(root, "lib/export/report-model.ts"), "utf8");
for (const marker of [
  "Asistencia de dirección",
  "Otros honorarios no académicos",
  "HONORARIOS NO ACADÉMICOS (SUBTOTAL)",
  "Gastos operacionales / Bienes y servicios",
  "Alimentos y bebidas",
  "TOTAL COSTOS Y GASTOS",
]) {
  if (!reportModelV111.includes(marker)) fail(`report-model.ts: falta alineación del flujo v10.11 ${marker}.`);
}
for (const forbidden of ["Honorarios académicos adicionales", "Detalle de costos y gastos registrados"]) {
  if (reportModelV111.includes(forbidden)) fail(`report-model.ts: no debe contener ${forbidden}.`);
}

// v10.12: trazabilidad de todos los parámetros usados en las exportaciones.
for (const marker of [
  "buildParameterReport",
  "Parámetros anuales",
  "Parámetros semestrales",
  "Descuentos de arancel",
  "Costos y gastos registrados",
  "Valor hora docencia presencial",
]) {
  if (!reportModelV111.includes(marker)) fail(`report-model.ts: falta exportación de parámetros v10.12 ${marker}.`);
}
const xlsxV112 = await readFile(path.join(root, "lib/export/xlsx.ts"), "utf8");
for (const marker of ["Parámetros completos", "Parámetros anuales", "Parámetros semestrales", "Descuentos", "Costos e ingresos", "buildParameterSheet"]) {
  if (!xlsxV112.includes(marker)) fail(`xlsx.ts: falta trazabilidad multipestaña v10.15 ${marker}.`);
}
const pdfV112 = await readFile(path.join(root, "lib/export/pdf.ts"), "utf8");
for (const marker of ["createParameterPageContent", "paginateParameterRows", "UNIDAD / DETALLE"]) {
  if (!pdfV112.includes(marker)) fail(`pdf.ts: falta anexo PDF de parámetros v10.12 ${marker}.`);
}
const downloadV112 = await readFile(path.join(root, "lib/export/download.ts"), "utf8");
if (!downloadV112.includes("buildParameterReport") || !downloadV112.includes("InstitutionalParameters")) {
  fail("download.ts: las exportaciones individuales deben recibir los parámetros institucionales y construir su anexo v10.12.");
}

// v10.15: portada institucional, PDF compacto, XLSX completo y eliminación verificable desde el flujo.
for (const marker of [
  "compactParameterReportForPdf",
  "Parámetros completos",
  "Duración oficial del programa",
  "Dirección aplicada al presupuesto",
]) {
  if (!reportModelV111.includes(marker)) fail(`report-model.ts: falta mejora v10.15 ${marker}.`);
}
for (const marker of ["PdfCover", "createCoverPageContent", "/Im1 Do", "DCTDecode"]) {
  if (!pdfV112.includes(marker)) fail(`pdf.ts: falta portada institucional v10.15 ${marker}.`);
}
for (const marker of ["/Portada2026.jpg", "compactParameterReportForPdf", "Cohorte ${budget.startYear}-${budget.startSemester}S"]) {
  if (!downloadV112.includes(marker)) fail(`download.ts: falta integración de portada/PDF v10.15 ${marker}.`);
}
for (const marker of ["flow-action-header", "onRemove={removeManualCost}", ">Quitar</button>"]) {
  if (!budgetWorkspaceV108.includes(marker)) fail(`BudgetWorkspace.tsx: falta eliminación desde flujo v10.15 ${marker}.`);
}
for (const marker of ["Agregar costo al flujo", "flow-remove-button", "window.confirm", "Costo: {item.name}"]) {
  if (!budgetWorkspaceV108.includes(marker)) fail(`BudgetWorkspace.tsx: falta evidencia funcional v10.15 ${marker}.`);
}
if (budgetWorkspaceV108.includes("Incluido: {item.name}")) {
  fail("BudgetWorkspace.tsx: v10.15 debe mostrar el costo como fila propia del flujo, no con el rótulo heredado Incluido.");
}
for (const marker of ["Parámetros anuales", "Parámetros semestrales", "Costos e ingresos"]) {
  if (!xlsxV112.includes(marker)) fail(`xlsx.ts: falta hoja específica v10.15 ${marker}.`);
}
if (!downloadV112.includes("Versión ${budget.programVersionLabel}\\nCohorte ${budget.startYear}-${budget.startSemester}S")) {
  fail("download.ts: la portada v10.15 debe separar versión y cohorte en dos líneas.");
}
// v10.15: exportación inequívoca. Los parámetros completos deben estar también
// en la primera hoja del XLSX y todas las páginas del PDF deben ser A4 verticales.
for (const marker of [
  'Presupuesto completo',
  'PARÁMETROS COMPLETOS UTILIZADOS EN EL CÁLCULO',
  'buildCompleteBudgetSheet',
  'workbookView activeTab="0"',
]) {
  if (!xlsxV112.includes(marker)) fail(`xlsx.ts: falta trazabilidad visible en primera hoja v10.15 ${marker}.`);
}
for (const marker of [
  'const PAGE_WIDTH = 595',
  'const PAGE_HEIGHT = 842',
  'const yearChunkSize = 3',
  'PDF completamente vertical',
  'Math.min(COVER_PAGE_WIDTH / cover.imageWidth',
]) {
  if (!pdfV112.includes(marker)) fail(`pdf.ts: falta PDF vertical completo v10.15 ${marker}.`);
}

const coverPathV113 = path.join(root, "public/Portada2026.jpg");
try {
  await readFile(coverPathV113);
} catch {
  fail("public/Portada2026.jpg: falta la portada institucional usada por la exportación PDF v10.15.");
}

// v10.16: estructura de subtotales del flujo de caja.
for (const marker of [
  'HONORARIOS ACADÉMICOS (SUBTOTAL)',
  'HONORARIOS NO ACADÉMICOS (SUBTOTAL)',
  'OTROS GASTOS (SUBTOTAL)',
  'EQUIPAMIENTOS (SUBTOTAL)',
  'BECAS Y AYUDAS (SUBTOTAL)',
  'FLOW_COST_GROUPS.equipment',
  'FLOW_COST_GROUPS.scholarshipsAid',
]) {
  if (!budgetWorkspaceV108.includes(marker)) fail(`BudgetWorkspace.tsx: falta subtotal v10.16 ${marker}.`);
}
for (const marker of [
  'const otherExpenses =',
  'const equipment = sumManualItems',
  'const scholarshipsAndAid =',
  'academicHonoraria + nonAcademicHonoraria + otherExpenses',
]) {
  if (!engineV108.includes(marker)) fail(`budget-engine.ts: falta cálculo de subtotales v10.16 ${marker}.`);
}
for (const marker of [
  'HONORARIOS ACADÉMICOS (SUBTOTAL)',
  'OTROS GASTOS (SUBTOTAL)',
  'EQUIPAMIENTOS (SUBTOTAL)',
  'BECAS Y AYUDAS (SUBTOTAL)',
  'flow.equipment > 0',
  'flow.scholarshipsAndAid > 0',
]) {
  if (!reportModelV111.includes(marker)) fail(`report-model.ts: falta estructura de subtotales v10.16 ${marker}.`);
}
if (!budgetWorkspaceV108.includes('"Equipamiento"') || !budgetWorkspaceV108.includes('"Becas y ayudas"')) {
  fail("BudgetWorkspace.tsx: v10.16 debe permitir clasificar costos como Equipamiento o Becas y ayudas.");
}

// v10.17: compatibilidad real del OOXML con Microsoft Excel.
for (const marker of [
  'OOXML compatible con Microsoft Excel',
  'replace(/[\\u0000-\\u0008',
  'sheetFormatPr defaultRowHeight="18"',
  'PARÁMETROS COMPLETOS UTILIZADOS EN EL CÁLCULO',
]) {
  if (!xlsxV112.includes(marker)) fail(`xlsx.ts: falta corrección de compatibilidad v10.17 ${marker}.`);
}
if (xlsxV112.includes('<autoFilter ref=')) {
  fail('xlsx.ts: v10.17 elimina autoFilter artesanal para evitar que Excel reemplace las hojas XML.');
}
if (xlsxV112.includes('<pageSetup orientation=')) {
  fail('xlsx.ts: v10.17 elimina pageSetup artesanal; la orientación vertical corresponde al PDF, no al XML XLSX manual.');
}

const prismaFactory = await readFile(path.join(root, "lib/database/prisma.ts"), "utf8");
// Analice sólo código ejecutable: los comentarios explicativos pueden mencionar
// globalThis como antipatrón y no deben producir falsos positivos en CI.
const prismaExecutable = prismaFactory
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/.*$/gm, "");
if (/\bglobalThis\b|\bglobalForPrisma\b|\bprismaBinding\b/.test(prismaExecutable)) {
  fail("lib/database/prisma.ts: no reutilice PrismaClient/PrismaD1 globalmente entre requests de Cloudflare Workers.");
}
if (!prismaExecutable.includes("new PrismaClient")) {
  fail("lib/database/prisma.ts: debe crear un PrismaClient ligado al binding D1 del request actual.");
}

const authHealth = await readFile(path.join(root, "app/api/auth/health/route.ts"), "utf8");
if (!authHealth.includes("AUTH_READY") || !authHealth.includes("BOOTSTRAP_ADMIN_PASSWORD")) {
  fail("app/api/auth/health/route.ts: falta el diagnóstico seguro de autenticación/D1.");
}

// Prisma/OpenNext: estas condiciones son obligatorias para el runtime workerd.
const nextConfigSource = await readFile(path.join(root, "next.config.ts"), "utf8");
if (!nextConfigSource.includes("serverExternalPackages")) {
  fail("next.config.ts: falta serverExternalPackages para Prisma/OpenNext.");
}
for (const pkg of ["@prisma/client", ".prisma/client"]) {
  if (!nextConfigSource.includes(pkg)) {
    fail(`next.config.ts: serverExternalPackages debe incluir ${pkg}.`);
  }
}
const prismaSchemaSource = await readFile(path.join(root, "prisma/schema.prisma"), "utf8");
if (/generator\s+client\s*\{[\s\S]*?\boutput\s*=/.test(prismaSchemaSource)) {
  fail("prisma/schema.prisma: no use output personalizado; OpenNext debe parchear el cliente estándar.");
}
const prismaClientVersion = packageJson.dependencies?.["@prisma/client"];
const prismaAdapterVersion = packageJson.dependencies?.["@prisma/adapter-d1"];
const prismaCliVersion = packageJson.devDependencies?.prisma;
if (!prismaClientVersion || prismaClientVersion !== prismaAdapterVersion || prismaClientVersion !== prismaCliVersion) {
  fail(`package.json: Prisma CLI, @prisma/client y @prisma/adapter-d1 deben coincidir. prisma=${prismaCliVersion ?? "?"}, client=${prismaClientVersion ?? "?"}, adapter=${prismaAdapterVersion ?? "?"}.`);
}


// OpenNext Cloudflare 1.x usa el runtime Node.js de Next.js. Una ruta Edge
// puede compilar en Next y fallar recién durante el bundle de OpenNext.
const edgeRuntimePattern = /export\s+const\s+runtime\s*=\s*["']edge["']/;
async function auditNoEdgeRuntime(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await auditNoEdgeRuntime(fullPath);
      continue;
    }
    if (!/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) continue;
    const source = await readFile(fullPath, "utf8");
    if (edgeRuntimePattern.test(source)) {
      fail(`${path.relative(root, fullPath)}: @opennextjs/cloudflare requiere runtime Node.js; elimine export const runtime = "edge".`);
    }
  }
}
await auditNoEdgeRuntime(path.join(root, "app"));

// v10.18: plantillas, modalidades, economías de escala, avisos y relato financiero.
const templateManagerV1018 = await readFile(path.join(root, "features/templates/components/TemplateManager.tsx"), "utf8");
for (const marker of ["Proyectar reajuste desde valor base", "Valor base manual", "Clonar plantilla", "SEMIPRESENCIAL", "E_LEARNING", "Economías de escala"]) {
  if (!templateManagerV1018.includes(marker)) fail(`TemplateManager v10.18: falta ${marker}.`);
}
const workspaceV1018 = await readFile(path.join(root, "features/budgets/components/BudgetWorkspace.tsx"), "utf8");
for (const marker of ["Clonar presupuesto", "Enviar por correo", "Economías de escala", "/api/workflow/recipients", "v10.28"]) {
  if (!workspaceV1018.includes(marker)) fail(`BudgetWorkspace v10.18: falta ${marker}.`);
}
const narrativeV1018 = await readFile(path.join(root, "lib/export/financial-narrative.ts"), "utf8");
for (const marker of ["Análisis económico-financiero de la cohorte", "arancel", "Resultado económico", "Variaciones entre cohortes"]) {
  if (!narrativeV1018.includes(marker)) fail(`Relato financiero v10.18: falta ${marker}.`);
}
const migrationV1018 = await readFile(path.join(root, "migrations/0008_templates_modalities_scale_notifications.sql"), "utf8");
for (const marker of ["SharedCourseEconomy", "BudgetNotification", "deliveryModality", "synchronousTeachingHours", "PARAMETRO_ANUAL", "BudgetTemplateItem_v10_18"]) {
  if (!migrationV1018.includes(marker)) fail(`Migración 0008: falta ${marker}.`);
}
const notificationRouteV1018 = await readFile(path.join(root, "app/api/notifications/email/route.ts"), "utf8");
for (const marker of ["RESEND_API_KEY", "NOTIFICATION_FROM_EMAIL", "mailtoUrl", "BudgetNotification"]) {
  if (!notificationRouteV1018.includes(marker)) fail(`Avisos por correo v10.18: falta ${marker}.`);
}
const workflowRecipientsV1018 = await readFile(path.join(root, "app/api/workflow/recipients/route.ts"), "utf8");
if (!workflowRecipientsV1018.includes("VISTO_BUENO") || !workflowRecipientsV1018.includes("APROBADOR")) {
  fail("Destinatarios workflow v10.18: faltan roles de V°B° o aprobación.");
}

// v10.19: consolidación por estado y proyección desde valor base manual.
const consolidationV1019 = await readFile(path.join(root, "lib/calculations/consolidation.ts"), "utf8");
for (const marker of ["institutional-approved", "institutional-active", "ACTIVE_CONSOLIDATION_STATUSES", '"En revisión", "Observado", "Aprobado"']) {
  if (!consolidationV1019.includes(marker)) fail(`Consolidación v10.19: falta ${marker}.`);
}
const consolidationPageV1019 = await readFile(path.join(root, "app/consolidado/page.tsx"), "utf8");
for (const marker of ["institutional-approved", "Borrador y Reemplazado nunca se suman", "Consolidado por programa (activos o aprobados)"]) {
  if (!consolidationPageV1019.includes(marker)) fail(`Pantalla consolidado v10.19: falta ${marker}.`);
}
const annualProjectionV1019 = await readFile(path.join(root, "lib/templates/annual-projection.ts"), "utf8");
for (const marker of ["projectAnnualValues", "projectedAnnualValue", "resolveAnnualTemplateValue"]) {
  if (!annualProjectionV1019.includes(marker)) fail(`Proyección anual v10.19: falta ${marker}.`);
}

// v10.21: guardado verificable de plantillas y matrícula anual profesional corregida.
const templateUpdateV1020 = await readFile(path.join(root, "app/api/templates/[templateId]/route.ts"), "utf8");
for (const marker of ["readTemplate", "normalizeItemKeys", "await runD1Batch(statements)", "const persisted = await readTemplate(templateId)"]) {
  if (!templateUpdateV1020.includes(marker)) fail(`Guardado de plantillas v10.21: falta ${marker}.`);
}
for (const marker of ["Guardando…", "Guardar cambios", "Plantilla guardada y verificada"]) {
  if (!templateManagerV1018.includes(marker)) fail(`TemplateManager v10.21: falta ${marker}.`);
}
const periodsV1020 = await readFile(path.join(root, "lib/calculations/periods.ts"), "utf8");
if (!periodsV1020.includes("getAnnualEnrollmentChargePeriods")) fail("Matrícula v10.21: falta helper único de periodos anuales de cobro.");
for (const marker of [
  "annualEnrollmentFee: nonNegative(stored.annualEnrollmentFee) > 0",
  "getAnnualEnrollmentChargePeriods(budget.startYear, budget.startSemester, budget.durationSemesters)",
  'discount.target === "ENROLLMENT"',
]) {
  if (!engineV108.includes(marker)) fail(`Matrícula v10.21: falta ${marker}.`);
}


// v10.23: selección canónica por programa y presupuesto. El programa de una cohorte
// es inmutable; cambiar el selector superior debe recargar un presupuesto exacto desde D1.
const budgetWorkspaceV1021 = await readFile(path.join(root, "features/budgets/components/BudgetWorkspace.tsx"), "utf8");
for (const marker of [
  "draftBudget",
  "setDraftBudget(nextBudget ? structuredClone(nextBudget) : null)",
  "setDirty(true)",
  "Programa del presupuesto",
  "El programa es parte de la identidad del presupuesto y no puede reasignarse",
  "Presupuesto / cohorte",
  "Toda la página quedó sincronizada con este presupuesto",
  "auditBudgetIntegrity",
  "beforeunload",
  'FUNCTIONAL_RELEASE = "v12.1.2"',
]) {
  if (!budgetWorkspaceV1021.includes(marker)) fail(`Aislamiento de presupuestos v10.23: falta ${marker}.`);
}
for (const forbidden of ["candidateBudgetId", "Aplicar filtro", "reasignará únicamente el presupuesto activo", "Programa del presupuesto<select"]) {
  if (budgetWorkspaceV1021.includes(forbidden)) fail(`Aislamiento de presupuestos v10.23: no debe permanecer ${forbidden}.`);
}
const globalsV1021 = await readFile(path.join(root, "app/globals.css"), "utf8");
for (const marker of ["isolated-budget-selector", "active-budget-context", "dirty-badge"]) {
  if (!globalsV1021.includes(marker)) fail(`UI selector aislado v10.21: falta ${marker}.`);
}


// v10.22: simplificación de parámetros profesionales, reajuste de staff, punto de equilibrio e importación local.
if (budgetWorkspaceV1021.includes("<th>Valor hora docente directa</th>")) {
  fail("BudgetWorkspace v10.22: Valores anuales del presupuesto no debe mostrar la columna Valor hora docente directa.");
}
for (const marker of [
  "Valores hora según modalidad",
  "<th>Hora sincrónica</th>",
  "beca de manutención mensual parte en $0",
  "Reajuste para el año siguiente (%)",
  "Aplicar → siguiente año",
  "Usar plantilla",
  "setInitialStudentsForAllSemesters",
  "Punto de equilibrio",
  "Viabilidad mínima de dictación",
  'FUNCTIONAL_RELEASE = "v12.1.2"',
]) {
  if (!budgetWorkspaceV1021.includes(marker)) fail(`BudgetWorkspace v10.22: falta ${marker}.`);
}
for (const marker of ["PROFESSIONAL_ENROLLMENT_BASE_YEAR = 2027", "PROFESSIONAL_ENROLLMENT_BASE_VALUE = 192_150", 'budget.program.type === "MAGISTER_PROFESIONAL" ? 0']) {
  if (!engineV108.includes(marker)) fail(`budget-engine.ts v10.22: falta ${marker}.`);
}
const breakEvenV1022 = await readFile(path.join(root, "lib/calculations/break-even.ts"), "utf8");
for (const marker of ["calculateBreakEvenEquivalentEnrollments", "minimumEquivalentEnrollments", "projectedFinalFlowAtMinimum"]) {
  if (!breakEvenV1022.includes(marker)) fail(`break-even.ts v10.22: falta ${marker}.`);
}
const importPageV1022 = await readFile(path.join(root, "app/importar-exportar/page.tsx"), "utf8");
const importerV1022 = await readFile(path.join(root, "lib/import/budget-file-import.ts"), "utf8");
for (const marker of ["Buscar archivo local", "Crear presupuesto importado", "analyzeBudgetFile", "vista previa"]) {
  if (!importPageV1022.includes(marker)) fail(`Importación v10.22: falta ${marker}.`);
}
for (const marker of ["parseXlsx", "DecompressionStream", "parametros completos", "analyzeGenericSheet", "Formato no soportado. Use .xlsx, .xlsm, .csv o .json"]) {
  if (!importerV1022.includes(marker)) fail(`Reconocimiento de archivos v10.22: falta ${marker}.`);
}
const migrationV1022 = await readFile(path.join(root, "migrations/0009_remove_seeded_operational_defaults.sql"), "utf8");
for (const marker of ["param-operating-expenses", "param-software-licenses", "param-diffusion-admission", 'SET "amount" = 0', 'UPDATE "BudgetAnnualOverride"', 'annualEnrollmentFee', 'MAGISTER_PROFESIONAL']) {
  if (!migrationV1022.includes(marker)) fail(`Migración 0009 v10.22: falta ${marker}.`);
}

// v10.23: barreras contra mezcla de programas/presupuestos y plantillas cruzadas.
const budgetRouteV1023 = await readFile(path.join(root, "app/api/budgets/[budgetId]/route.ts"), "utf8");
for (const marker of ["PROGRAM_IMMUTABLE", "COHORT_PROGRAM_MISMATCH", "TEMPLATE_PROGRAM_MISMATCH"]) {
  if (!budgetRouteV1023.includes(marker)) fail(`API presupuesto v10.23: falta ${marker}.`);
}
if (budgetRouteV1023.includes('assign("programId"')) fail('API presupuesto v10.23: programId no debe actualizarse en un presupuesto existente.');
const integrityV1023 = await readFile(path.join(root, "lib/validation/budget-integrity.ts"), "utf8");
for (const marker of ["auditBudgetIntegrity", "COHORT_PROGRAM_PREFIX_MISMATCH", "templateAppliesToProgram", "canonicalCohortName"]) {
  if (!integrityV1023.includes(marker)) fail(`Auditoría de integridad v10.23: falta ${marker}.`);
}
if (importPageV1022.includes('programs[0]?.id')) fail('Importación v10.23: no debe asignar silenciosamente el primer programa cuando el archivo no identifica uno.');
for (const marker of ['!template.programId || template.programId === budget.program.id', 'fetch(`/api/budgets/${nextId}`', 'setSelectedTemplateId(nextBudget?.appliedTemplateId ?? "")']) {
  if (!budgetWorkspaceV1021.includes(marker)) fail(`Aislamiento v10.23: falta ${marker}.`);
}


// v10.24: selector de programas vivo y compactación institucional.
for (const marker of [
  'programs.map((program) => <option',
  'setProgramFilterId(nextProgramId)',
  'setDraftBudget(null)',
  'Sin presupuestos para este programa',
  'Actualizar listas',
  'Todos los programas activos creados en el módulo Programas quedan disponibles aquí',
]) {
  if (!budgetWorkspaceV1021.includes(marker)) fail(`Selector de programas v10.24: falta ${marker}.`);
}
for (const marker of ['--black:#000000', '--mustard:#FFB344', '--beige:#FFF8E5', 'compact-selector']) {
  if (!globalsV1021.includes(marker)) fail(`UI institucional v10.24: falta ${marker}.`);
}


// v10.25: exportación profesional con la estructura y fórmulas de la planilla institucional.
const institutionalXlsxV1025 = await readFile(path.join(root, "lib/export/institutional-budget-xlsx.ts"), "utf8");
for (const marker of [
  "createInstitutionalFormulaBudgetXlsx",
  "canUseFormulaTemplate",
  "totalStudentsRow}*Parámetros!$B$6",
  "SUM(B11,B16,B19,B21,B24,B26,B28,B31,B33,B36)",
  'calcMode="auto"',
  'forceFullCalc="1"',
  'files.delete("xl/calcChain.xml")',
  "Use a function replacer",
  '"Arancel total del programa"',
  '"Matrícula anual"',
  '"Matrícula única"',
  'result.pricing.programTotalTuition',
]) {
  if (!institutionalXlsxV1025.includes(marker)) fail(`Exportación XLSX institucional v10.25: falta ${marker}.`);
}
for (const marker of [
  "/templates/presupuesto-profesional-formula-base-v10-30.xlsx",
  "cache: \"no-store\"",
  "INSTITUTIONAL_TEMPLATE_SHA256",
  "createInstitutionalFormulaBudgetXlsx",
  "institutionalBudgetFilename",
  "institutionalTemplateCompatibilityIssue",
]) {
  if (!downloadV112.includes(marker)) fail(`download.ts v10.25: falta integración institucional ${marker}.`);
}
const formulaTemplateV1025 = await readFile(path.join(root, "public/templates/presupuesto-profesional-formula-base-v10-30.xlsx"));
if (formulaTemplateV1025.byteLength < 20000) fail("Plantilla XLSX v10.25: el archivo institucional parece incompleto.");
const formulaTemplateHashV1025 = createHash("sha256").update(formulaTemplateV1025).digest("hex");
const expectedFormulaTemplateHashV1025 = "24e7b6a886161646d2db9ff9015d261ecaebdb86b6548bd292baddbd5d89853e";
if (formulaTemplateHashV1025 !== expectedFormulaTemplateHashV1025) {
  fail(`Plantilla XLSX v10.25: el archivo institucional cambió. SHA-256 esperado ${expectedFormulaTemplateHashV1025}; actual ${formulaTemplateHashV1025}.`);
}
if (!(packageJson.scripts?.["test:institutional-xlsx"] ?? "").includes("institutional-xlsx.test.mjs")) {
  fail("package.json v10.25: falta test:institutional-xlsx.");
}
if (!(packageJson.scripts?.["quality:cloudflare"] ?? "").includes("test:institutional-xlsx")) {
  fail("package.json v10.25: quality:cloudflare debe ejecutar test:institutional-xlsx.");
}
// v10.30: no reutilizar plantilla XLSX antigua en caché ni volver silenciosamente al exportador general.
for (const marker of [
  "presupuesto-profesional-formula-base-v10-30.xlsx",
  'cache: "no-store"',
  "INSTITUTIONAL_TEMPLATE_SHA256",
  "PLANTILLA_INSTITUCIONAL_OBSOLETA",
  "Los presupuestos con arancel total usan el XLSX trazable general",
]) {
  if (!downloadV112.includes(marker) && !institutionalXlsxV1025.includes(marker)) fail(`XLSX v10.30: falta control anti-regresión ${marker}.`);
}
for (const marker of ["insertRowsFromTemplate", "extraCourseRows", "extraGenericRows", "courseEndRow", "directCostRow", "payable > 120", "generic > 40"]) {
  if (!institutionalXlsxV1025.includes(marker)) fail(`XLSX v11.0.3: falta expansión curricular dinámica ${marker}.`);
}
if (institutionalXlsxV1025.includes("payable > 13")) fail("XLSX v11.0.3: reapareció el límite rígido de 13 asignaturas valorizables.");
for (const marker of ["exportableDiscounts", "discountSlots", "extraDiscountRows", "weightedDiscountStudentsForItem", "totalTuitionIncomeRow"]) {
  if (!institutionalXlsxV1025.includes(marker)) fail(`XLSX v11.0.3: falta expansión dinámica de descuentos ${marker}.`);
}
if (institutionalXlsxV1025.includes("admite hasta dos tasas de descuento")) fail("XLSX v11.0.3: reapareció el límite rígido de dos descuentos.");
if (institutionalXlsxV1025.includes("distinctDiscountRates")) fail("XLSX v11.0.3: el exportador volvió a agrupar descuentos por tasa en vez de conservar cada beneficio.");
const institutionalXlsxTestsV1103 = await readFile(path.join(root, "demo/tests/institutional-xlsx.test.mjs"), "utf8");
if (!institutionalXlsxTestsV1103.includes("v11.0.3 exporta N descuentos como filas independientes")) fail("XLSX v11.0.3: falta prueba de múltiples descuentos.");

// v11.0.4: matrícula reconocida como ingreso y financiamiento institucional fijo.
const budgetEngineV1104 = engineV108;
const budgetWorkspaceV1104 = budgetWorkspaceV108;
const reportModelV1104 = await readFile(path.join(root, "lib/export/report-model.ts"), "utf8");
for (const marker of ["institutionalFinancing", "recognizedEnrollmentFee + externalIncome + institutionalFinancing", "No incorpora matrícula reconocida ni financiamiento institucional"]) if (!budgetEngineV1104.includes(marker)) fail(`v11.0.4 motor: falta ${marker}.`);
for (const marker of ["Agregar financiamiento institucional", "Monto fijo del proyecto", "Matrícula reconocida (ingreso del programa)", "INGRESOS TOTAL"]) if (!budgetWorkspaceV1104.includes(marker)) fail(`v11.0.4 interfaz: falta ${marker}.`);
for (const marker of ["Financiamiento institucional", "Matrícula reconocida (ingreso del programa)", "Base overhead (solo arancel neto sujeto a cobro)"]) if (!reportModelV1104.includes(marker)) fail(`v11.0.4 reportes: falta ${marker}.`);
if (!institutionalXlsxTestsV1103.includes("v11.0.4 suma matrícula reconocida y financiamiento institucional fijo")) fail("XLSX v11.0.4: falta prueba de ingresos reconocidos/fijos.");

// v11.0.6: incobrabilidad particular ajustable por presupuesto/cohorte.
const budgetApiCreateV1105 = await readFile(path.join(root, "app/api/budgets/route.ts"), "utf8");
const budgetApiUpdateV1105 = await readFile(path.join(root, "app/api/budgets/[budgetId]/route.ts"), "utf8");
const budgetEngineTestsV1105 = await readFile(path.join(root, "tests/unit/budget-engine.test.ts"), "utf8");
const migrationV1105 = await readFile(path.join(root, "migrations/0012_budget_bad_debt_rate.sql"), "utf8");
for (const marker of ["effectiveBadDebtRate", "budget.badDebtRate", "tuitionAfterBenefits * clampRate(badDebtRate)"]) if (!budgetEngineV1104.includes(marker)) fail(`v11.0.6 motor: falta ${marker}.`);
for (const marker of ["Incobrabilidad (%)", "Editable para esta formulación", "Incobrabilidad aplicada a esta formulación"]) if (!budgetWorkspaceV1104.includes(marker)) fail(`v11.0.6 interfaz: falta ${marker}.`);
for (const marker of ["badDebtRate: z.number().min(0).max(1)", '"badDebtRate"']) if (!budgetApiCreateV1105.includes(marker) || !budgetApiUpdateV1105.includes(marker)) fail(`v11.0.6 API: falta ${marker}.`);
if (!reportModelV1104.includes("effectiveBadDebtRate(budget, parameters)")) fail("v11.0.6 reportes: falta incobrabilidad efectiva de la formulación.");
if (!budgetEngineTestsV1105.includes("v11.0.5 permite ajustar la incobrabilidad por presupuesto")) fail("v11.0.6 pruebas: falta test de incobrabilidad ajustable.");
if (!migrationV1105.includes('ADD COLUMN "badDebtRate"')) fail("v11.0.6: falta migración de incobrabilidad por presupuesto.");


// v10.26: malla curricular editable/importable y valorización docente por asignatura.
const curriculumEditorV1026 = await readFile(path.join(root, "features/programs/components/CurriculumEditor.tsx"), "utf8");
const curriculumImportV1026 = await readFile(path.join(root, "lib/import/curriculum-file-import.ts"), "utf8");
const curriculumLoadV1026 = await readFile(path.join(root, "lib/curriculum/budget-load.ts"), "utf8");
const programApiV1026 = await readFile(path.join(root, "app/api/programs/route.ts"), "utf8");
for (const marker of ["Importar malla Excel", "Competencia genérica", "Factor async.", "Compartida con", "Secciones", "Semanas"]) {
  if (!curriculumEditorV1026.includes(marker)) fail(`Malla curricular v10.26: falta ${marker}.`);
}
for (const marker of ["semesterFromLevel", "horas.*trabajo directo", "horas.*trabajo autonomo", "SCT-Chile"]) {
  if (!curriculumImportV1026.includes(marker)) fail(`Importador curricular v10.26: falta ${marker}.`);
}
for (const marker of ["applyProgramCurriculumToBudget", "asynchronousRateFactor", "sharedWithProgramIds", "COMPETENCIA_GENERICA"]) {
  if (!curriculumLoadV1026.includes(marker)) fail(`Carga curricular v10.26: falta ${marker}.`);
}
if (!programApiV1026.includes("curriculumCourses")) fail("Programas v10.26: la API debe persistir la malla curricular.");
for (const marker of ["payableCurriculumCourses", "genericCurriculumCourses", "punto de equilibrio", "matrículas equivalentes", "Costo Directo de Docencia"]) {
  if (!institutionalXlsxV1025.includes(marker)) fail(`XLSX mejorado v10.26: falta ${marker}.`);
}

// Ajuste menor v10.25: el punto de equilibrio no debe exponer el texto “flujo simulado”.
const breakEvenUiV1025 = await readFile(path.join(root, "features/budgets/components/BudgetWorkspace.tsx"), "utf8");
const reportModelV1025 = await readFile(path.join(root, "lib/export/report-model.ts"), "utf8");
const financialNarrativeV1025 = await readFile(path.join(root, "lib/export/financial-narrative.ts"), "utf8");
for (const [label, content] of [
  ["BudgetWorkspace.tsx", breakEvenUiV1025],
  ["report-model.ts", reportModelV1025],
  ["financial-narrative.ts", financialNarrativeV1025],
]) {
  if (/flujo(?: final)? simulado|simulado no negativo/i.test(content)) {
    fail(`${label}: no debe mostrarse la expresión “flujo simulado” en el punto de equilibrio.`);
  }
}


// v10.28: sincronización curricular visible, sugerencia de equilibrio y defaults de graduación/descuentos.
const budgetWorkspaceV1027 = await readFile(path.join(root, "features/budgets/components/BudgetWorkspace.tsx"), "utf8");
for (const marker of [
  "applyCurriculumToActiveBudget",
  "Sugerir equilibrio",
  "curriculumBreakEvenSuggestion",
  "synchronizeInitialStudents",
  "fullProgramDiscountRange",
  "Horas sincrónicas",
  "Horas asincrónicas",
]) {
  if (!budgetWorkspaceV1027.includes(marker)) fail(`Presupuestos v10.28: falta ${marker}.`);
}

const formDefaultsV1027 = await readFile(path.join(root, "lib/budgets/form-defaults.ts"), "utf8");
for (const marker of ["graduatingStudents: index === lastIndex ? value", "endYear: last.year", "endSemester: last.semester"]) {
  if (!formDefaultsV1027.includes(marker)) fail(`Defaults v10.28: falta ${marker}.`);
}


// v10.28: importación curricular multinivel y trazabilidad de asignaturas aplicadas.
const curriculumImportV1028 = await readFile(path.join(root, "lib/import/curriculum-file-import.ts"), "utf8");
for (const marker of ["combineHeaderRows", "recognizedHeaderKeys", "best.row + best.depth", "componentDirect"]) {
  if (!curriculumImportV1028.includes(marker)) fail(`Importador curricular v10.28: falta ${marker}.`);
}
const curriculumLoadV1028 = await readFile(path.join(root, "lib/curriculum/budget-load.ts"), "utf8");
for (const marker of ["curriculumCourseWeeklyDirectHours", "theoryWeeklyHours", "laboratoryWeeklyHours", "workshopWeeklyHours"]) {
  if (!curriculumLoadV1028.includes(marker)) fail(`Carga curricular v10.28: falta ${marker}.`);
}
const budgetWorkspaceV1028 = await readFile(path.join(root, "features/budgets/components/BudgetWorkspace.tsx"), "utf8");
for (const marker of ["Asignaturas vinculadas a esta formulación", "Malla reconocida, pero sin horas docentes", "Horas aplicadas", 'FUNCTIONAL_RELEASE = "v12.1.2"']) {
  if (!budgetWorkspaceV1028.includes(marker)) fail(`Presupuestos v10.28: falta ${marker}.`);
}

// v10.30: consolidación semestral de malla en la bolsa docente efectiva.
for (const marker of ["curriculumCourseAppliedMode", 'modality === "PRESENCIAL"', 'return "PRESENCIAL"']) {
  if (!curriculumLoadV1028.includes(marker)) fail(`Carga curricular v10.30: falta ${marker}.`);
}
for (const marker of ["Bolsa de carga", "Horas docentes presenciales", "Cohorte presencial", 'FUNCTIONAL_RELEASE = "v12.1.2"']) {
  if (!budgetWorkspaceV1028.includes(marker)) fail(`Presupuestos v10.30: falta ${marker}.`);
}

// v10.31: memorándum institucional, relato económico-financiero histórico y nombres de archivo limpios.
const memorandumV1031 = await readFile(path.join(root, "lib/export/memorandum.ts"), "utf8");
const memorandumTemplateV1031 = await readFile(path.join(root, "public/templates/memorandum-presupuesto-base-v11-0-6.docx"));
const pdfV1031 = await readFile(path.join(root, "lib/export/pdf.ts"), "utf8");
const importExportV1031 = await readFile(path.join(root, "app/importar-exportar/page.tsx"), "utf8");
for (const marker of ["createBudgetMemorandumDocx", "MEMORÁNDUM N.º", "Junto con saludar, remito para su revisión y aprobación", "resultado económico acumulado proyectado", "Saluda atentamente,", "DR. JORGE RODRÍGUEZ BECERRA"]) {
  if (!memorandumV1031.includes(marker)) fail(`Memorándum ejecutivo VRAF: falta ${marker}.`);
}
if (memorandumTemplateV1031.byteLength < 20000) fail("Memorándum v10.31: la plantilla DOCX institucional parece incompleta.");
for (const marker of ["downloadBudgetMemorandum", "normalizeDownloadFilename", "memorandum-presupuesto-base-v11-0-6.docx", 'cache: "no-store"']) {
  if (!downloadV112.includes(marker)) fail(`Descargas v10.31: falta ${marker}.`);
}
for (const marker of ["Descargar memorándum", 'exportBudget("memo")']) {
  if (!budgetWorkspaceV1028.includes(marker)) fail(`Presupuestos v10.31: falta ${marker}.`);
}
if (!importExportV1031.includes("Memorándum presupuestario") || !importExportV1031.includes("downloadBudgetMemorandum")) fail("Importar/exportar v10.31: falta acceso al memorándum.");
for (const marker of ["buildHistoricalCohortSnapshots", 'candidate.status === "Aprobado"', "1. Antecedentes de la cohorte", "7. Variaciones entre cohortes", "comparisonTable"]) {
  if (!financialNarrativeV1025.includes(marker)) fail(`Relato financiero v10.31: falta ${marker}.`);
}
for (const forbidden of ["Conclusión financiera", "esta Vicerrectoría aprueba", "se rechaza"]) {
  if (financialNarrativeV1025.includes(forbidden)) fail(`Relato financiero v10.31: no debe contener ${forbidden}.`);
}
for (const marker of ["createNarrativeTablePageContent", "Serie histórica de cohortes aprobadas del mismo programa", "comparisonTablePages"]) {
  if (!pdfV1031.includes(marker)) fail(`PDF v10.31: falta ${marker}.`);
}
for (const marker of ["Supuestos económicos esenciales utilizados en la formulación", 'if (row.section === "Parámetros institucionales generales") return false', 'if (row.section === "Descuentos de arancel" || row.section === "Descuentos de matrícula")']) {
  if (!reportModelV1025.includes(marker)) fail(`Parámetros PDF v10.31: falta control ${marker}.`);
}
if (!(packageJson.scripts?.["test:documents"] ?? "").includes("memorandum-export.test.mjs")) fail("package.json v10.31: falta test:documents.");
if (!(packageJson.scripts?.["quality:cloudflare"] ?? "").includes("test:documents")) fail("package.json v10.31: quality:cloudflare debe ejecutar test:documents.");

// v10.32: importación parcial no bloqueante con trazabilidad de pendientes.
const budgetImportV1032 = await readFile(path.join(root, "lib/import/budget-file-import.ts"), "utf8");
for (const marker of ["pendingImportedBudgetFields", "inferences: string[]", "la importación parcial seguirá habilitada", "firstAnnualYear"]) {
  if (!budgetImportV1032.includes(marker)) fail(`Importación v10.32: falta ${marker}.`);
}
for (const marker of ["Importar como borrador con pendientes", "Revisión requerida, pero la importación no se bloquea", "Pendientes que quedarán marcados en el Borrador", "pendingNote", "detailIssue"]) {
  if (!importExportV1031.includes(marker)) fail(`Importar/exportar v10.32: falta ${marker}.`);
}
for (const marker of ["importPendingFields", "Presupuesto importado con datos pendientes de completar", "Marcar pendientes como revisados"]) {
  if (!budgetWorkspaceV1028.includes(marker)) fail(`Presupuestos v10.32: falta ${marker}.`);
}

for (const message of warnings) console.warn(`ADVERTENCIA: ${message}`);

// v11.0: Planes Anuales de Dictación exclusivos de programas profesionales.
const v11Schema = await readFile(path.join(root, "prisma/schema.prisma"), "utf8");
const v11Engine = await readFile(path.join(root, "lib/annual-offerings/engine.ts"), "utf8");
const v11Page = await readFile(path.join(root, "app/planes-anuales/page.tsx"), "utf8");
const v11Migration = await readFile(path.join(root, "migrations/0011_professional_annual_offering_plans.sql"), "utf8");
for (const marker of ["ProgramIntakeWindow", "AnnualOfferingPlan", "annualPlanningEnabled", "maxAnnualIntakes"]) if (!v11Schema.includes(marker)) fail(`v11.0 schema: falta ${marker}.`);
for (const marker of ["calculateAnnualOfferingPlan", "normalizedStaff", "minimumEquivalentEnrollments", "scenarios"]) if (!v11Engine.includes(marker)) fail(`v11.0 motor anual: falta ${marker}.`);
for (const marker of ["Planes anuales de dictación", "Descargar memorándum", "Exportar XLSX", "Exportar PDF"]) if (!v11Page.includes(marker)) fail(`v11.0 interfaz anual: falta ${marker}.`);
if (!v11Migration.includes('CREATE TABLE "AnnualOfferingPlan"')) fail("v11.0: falta migración de Plan Anual.");

// v11.0.3: detecta pruebas antiguas del relato antes de ejecutar Vitest.
const exportParametersTestV1101 = await readFile(path.join(root, "tests/unit/export-parameters.test.ts"), "utf8");
const narrativeFeatureTestV1101 = await readFile(path.join(root, "tests/unit/v1018-features.test.ts"), "utf8");
const narrativeTitleV1101 = "Análisis económico-financiero de la cohorte";
if (!exportParametersTestV1101.includes(narrativeTitleV1101)) fail("v11.0.3 tests: export-parameters.test.ts conserva el título antiguo del relato.");
if (!narrativeFeatureTestV1101.includes(narrativeTitleV1101)) fail("v11.0.3 tests: v1018-features.test.ts conserva el título antiguo del relato.");


// v11.0.6: memorándum alineado con el modelo institucional entregado por Escuela de Postgrado.
const memorandumV1106 = await readFile(path.join(root, "lib/export/memorandum.ts"), "utf8");
const memorandumTemplateV1106 = await readFile(path.join(root, "public/templates/memorandum-presupuesto-base-v11-0-6.docx"));
const memorandumTestV1106 = await readFile(path.join(root, "demo/tests/memorandum-export.test.mjs"), "utf8");
for (const marker of ["Junto con saludar, remito para su revisión y aprobación la proyección presupuestaria de la cohorte", "Cabe señalar que la presente proyección se formula considerando el inicio de la cohorte", "incobrabilidad estimada", "resultado económico acumulado proyectado", "En virtud de lo anterior, solicito a usted revisar y, de estimarlo procedente, aprobar la proyección presupuestaria adjunta.", "effectiveBadDebtRate", "recognizedEnrollmentFee", "institutionalFinancing"]) if (!memorandumV1106.includes(marker)) fail(`Memorándum ejecutivo VRAF: falta ${marker}.`);
if (memorandumTemplateV1106.byteLength < 20000) fail("Memorándum ejecutivo VRAF: la plantilla institucional parece incompleta.");
for (const marker of ["memorandum-presupuesto-base-v11-0-6.docx", "Junto con saludar, remito para su revisión y aprobación la proyección presupuestaria de la cohorte", "En virtud de lo anterior"]) if (!memorandumTestV1106.includes(marker)) fail(`Memorándum ejecutivo VRAF test: falta ${marker}.`);
if (!downloadV112.includes("XXX - ${yearShort} VRAF ${budget.program.name} ${budget.startYear} - ${budget.startSemester}S.docx")) fail("Memorándum ejecutivo VRAF: falta nomenclatura de descarga.");

// v12.1.2: punto de equilibrio institucional completo = costos fijos / (aporte arancel + aporte matrícula).
const institutionalXlsxV1108 = await readFile(path.join(root, "lib/export/institutional-budget-xlsx.ts"), "utf8");
const institutionalXlsxTestV1108 = await readFile(path.join(root, "demo/tests/institutional-xlsx.test.mjs"), "utf8");
const breakEvenV1108 = await readFile(path.join(root, "lib/calculations/break-even.ts"), "utf8");
for (const marker of ["export function breakEvenExcelFormula", "yearColumnsOrLastColumn: string[] | string", "const currentNetContribution", "const finalBalance", "MAX(0,", "SUM('FLUJO TOTAL'!${firstYearColumn}7:${lastYearColumn}7)", "nonOperationalIncomeTotal", "${firstYearColumn}${resolvedEquivalentStudentsRow}", "matrículas equivalentes", "ROUNDUP(B${equilibriumRow},0)"]) if (!institutionalXlsxV1108.includes(marker)) fail(`XLSX v13.0.10 punto de equilibrio: falta ${marker}.`);
for (const marker of ["v12.1.2 exporta el punto de equilibrio incorporando matrícula y guía de tesis", "IFERROR(MAX(0,B7-('FLUJO TOTAL'!C40*B7/", "SUM('FLUJO TOTAL'!B7:C7)", "ROUNDUP(B14,0)"]) if (!institutionalXlsxTestV1108.includes(marker)) fail(`XLSX v13.0.10 pruebas: falta ${marker}.`);
for (const marker of ["calculateBreakEvenComponents", "flow.totalExpenses - flow.centralOverhead - flow.facultyOverhead - flow.thesisGuidanceCost", "enrollmentPerActualStudent - thesisGuidancePerActualStudent", "actualStudentsReference / equivalentEnrollmentsReference", "contributionPerEquivalentEnrollment", "financialFixedRequirement", "current.finalAccumulatedFlow"]) if (!breakEvenV1108.includes(marker)) fail(`Motor v13.0.10 punto de equilibrio: falta ${marker}.`);

// v11.0.9: etiquetas limpias en Flujo estudiantes; las fórmulas permanecen en B14/B15.
if (institutionalXlsxV1108.includes("matrículas equivalentes (fórmula)")) fail("XLSX v11.0.9: no debe mostrarse (fórmula) en la etiqueta de matrículas equivalentes.");
if (institutionalXlsxV1108.includes("estudiantes (redondeo fórmula)")) fail("XLSX v11.0.9: la etiqueta de estudiantes debe ser limpia.");
for (const marker of ["matrículas equivalentes", "ROUNDUP(B${equilibriumRow},0)"]) if (!institutionalXlsxV1108.includes(marker)) fail(`XLSX v11.0.9 etiquetas: falta ${marker}.`);


// v11.0.10: etiquetas exactas y limpias del punto de equilibrio en el XLSX institucional.
const institutionalXlsxV1110 = await readFile(path.join(root, "lib/export/institutional-budget-xlsx.ts"), "utf8");
const institutionalXlsxTestV1110 = await readFile(path.join(root, "demo/tests/institutional-xlsx.test.mjs"), "utf8");
for (const marker of ['setText(s2, `C${equilibriumRow}`, "matrículas equivalentes")', 'setText(s2, `C${equilibriumWholeStudentsRow}`, "estudiantes")']) if (!institutionalXlsxV1110.includes(marker)) fail(`XLSX v11.0.10 etiquetas exactas: falta ${marker}.`);
for (const forbidden of ["matrículas equivalentes (fórmula)", "estudiantes (redondeo fórmula)"]) if (institutionalXlsxV1110.includes(forbidden)) fail(`XLSX v11.0.10: no debe exportar la etiqueta ${forbidden}.`);
for (const marker of ['inlineTextForCell(studentXml, "C14")', 'inlineTextForCell(studentXml, "C15")', '"matrículas equivalentes"', '"estudiantes"']) if (!institutionalXlsxTestV1110.includes(marker)) fail(`XLSX v11.0.10 pruebas de etiquetas: falta ${marker}.`);


// v11.0.11: etiquetas de descuento vinculadas al porcentaje de Parámetros.
const institutionalXlsxV1111 = await readFile(path.join(root, "lib/export/institutional-budget-xlsx.ts"), "utf8");
const institutionalXlsxTestV1111 = await readFile(path.join(root, "demo/tests/institutional-xlsx.test.mjs"), "utf8");
for (const marker of ["setTextFormula", 'CONCATENATE(\"Descuento ",((+Parámetros!B${parameterRow})*100),\"%\")', 'setTextFormula(s2, `A${studentRow}`', 'setTextFormula(s2, `A${incomeRow}`']) if (!institutionalXlsxV1111.includes(marker)) fail(`XLSX v11.0.11 descuentos visibles: falta ${marker}.`);
if (institutionalXlsxV1111.includes('`Ingresos arancel ${label}`')) fail("XLSX v11.0.11: las filas con descuento no deben anteponer 'Ingresos arancel'.");
for (const marker of ["v11.0.11 muestra Descuento X% en Flujo estudiantes mediante fórmula vinculada a Parámetros", 'CONCATENATE(&quot;Descuento &quot;,((+Parámetros!B11)*100),&quot;%&quot;)', 'studentXml.includes("Ingresos arancel Descuento")']) if (!institutionalXlsxTestV1111.includes(marker)) fail(`XLSX v11.0.11 pruebas: falta ${marker}.`);


// v11.1.0: arancel total del programa y modalidades de matrícula.
const billingV1110 = await readFile(path.join(root, "lib/calculations/billing.ts"), "utf8");
const engineV1110 = `${await readFile(path.join(root, "lib/calculations/budget-engine.ts"), "utf8")}
${await readFile(path.join(root, "lib/finance/revenue-engine.ts"), "utf8")}
${billingV1110}`;
const workspaceV1110 = await readFile(path.join(root, "features/budgets/components/BudgetWorkspace.tsx"), "utf8");
const migrationV1110 = await readFile(path.join(root, "migrations/0013_program_total_billing.sql"), "utf8");
const billingTestV1110 = await readFile(path.join(root, "demo/tests/program-total-billing.test.mjs"), "utf8");
for (const marker of ["PROGRAM_TOTAL", "SINGLE_SPECIAL", "SEMESTER", "normalizedTuitionDistribution", "enrollmentChargePeriodsForBudget"]) if (!billingV1110.includes(marker)) fail(`Facturación v11.1.0: falta ${marker}.`);
for (const marker of ["tuitionDistributionShareForYear", "enrollmentDiscounts", 'discount.target === "ENROLLMENT"', "programTotalTuition"]) if (!engineV1110.includes(marker)) fail(`Motor v11.1.0: falta ${marker}.`);
for (const marker of ["Estructura de cobro", "Arancel total del programa", "Matrícula única / especial", "Matrícula semestral", "Distribución del arancel", "Aplicar sobre"]) if (!workspaceV1110.includes(marker)) fail(`UI v11.1.0: falta ${marker}.`);
for (const marker of ["tuitionPricingMode", "programTotalTuition", "tuitionSemesterDistribution", 'ADD COLUMN "target"']) if (!migrationV1110.includes(marker)) fail(`Migración v11.1.0: falta ${marker}.`);
for (const marker of ["arancel total de 3 semestres", "matrícula semestral", "distribución personalizada 40/35/25", "presupuesto histórico"]) if (!billingTestV1110.includes(marker)) fail(`Pruebas v11.1.0: falta ${marker}.`);


// v12.0.0: motor financiero semestral desacoplado y design system enterprise.
const revenueEngineV1200 = await readFile(path.join(root, "lib/finance/revenue-engine.ts"), "utf8");
const costEngineV1200 = await readFile(path.join(root, "lib/finance/cost-engine.ts"), "utf8");
const budgetEngineV1200 = await readFile(path.join(root, "lib/calculations/budget-engine.ts"), "utf8");
const typesV1200 = await readFile(path.join(root, "lib/calculations/types.ts"), "utf8");
const financeTestsV1200 = await readFile(path.join(root, "demo/tests/financial-engine-v12.test.mjs"), "utf8");
const cssV1200 = await readFile(path.join(root, "app/globals.css"), "utf8");
const shellV1200 = await readFile(path.join(root, "components/AppShell.tsx"), "utf8");
const dashboardV1200 = await readFile(path.join(root, "app/page.tsx"), "utf8");
const packageV1200 = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
for (const marker of ["SemesterRevenueLedgerLine", "buildPricingSnapshot", "calculateRevenueEngine", "tuitionUnitPrice", "recognizedEnrollmentFee"]) if (!revenueEngineV1200.includes(marker)) fail(`Motor v12 ingresos: falta ${marker}.`);
for (const marker of ["calculateAnnualCosts", "fixedExpensesBeforeOverhead", "sharedCourseSavings", "scholarshipsAndAid"]) if (!costEngineV1200.includes(marker)) fail(`Motor v12 costos: falta ${marker}.`);
for (const marker of ["calculateRevenueEngine", "calculateAnnualCosts", "revenueLedger: revenueEngine.semesterLedger", "pricing: revenueEngine.pricing"]) if (!budgetEngineV1200.includes(marker)) fail(`Orquestador v12: falta ${marker}.`);
for (const marker of ["PricingTrace", "SemesterRevenueTrace", "revenueLedger: SemesterRevenueTrace[]"]) if (!typesV1200.includes(marker)) fail(`Trazabilidad v12: falta ${marker}.`);
for (const marker of ["presupuesto histórico conserva exactamente", "ledger semestral separa precio", "iniciar en 2S cambia el año", "cuotas son forma de pago"]) if (!financeTestsV1200.includes(marker)) fail(`Pruebas v12: falta ${marker}.`);
for (const marker of ["#0B0F17", "#111827", "#2563EB", "#10B981", "#F43F5E", "font-variant-numeric: tabular-nums", "cubic-bezier(.16,1,.3,1)", "backdrop-filter: blur(16px)"]) if (!cssV1200.includes(marker)) fail(`Design system v12: falta ${marker}.`);
for (const marker of ["postgrado-budget-theme", "Motor v12 activo", "v12.1.2", "2.1.2-d1-web"]) if (!shellV1200.includes(marker)) fail(`AppShell v12: falta ${marker}.`);
for (const marker of ["institutional-active", "FinancialProfileChart", "Ingresos y egresos institucionales"]) if (!dashboardV1200.includes(marker)) fail(`Dashboard v12: falta ${marker}.`);
for (const dependency of ["tailwindcss", "postcss", "autoprefixer"]) if (!packageV1200.devDependencies?.[dependency]) fail(`Tailwind v12: falta dependencia ${dependency}.`);


// v12.0.1: auditoría correctiva de consolidación, validación server-side y coherencia visual.
const consolidationV1201 = await readFile(path.join(root, "lib/calculations/consolidation.ts"), "utf8");
const billingValidationV1201 = await readFile(path.join(root, "lib/validation/billing-config.ts"), "utf8");
const budgetApiCreateV1201 = await readFile(path.join(root, "app/api/budgets/route.ts"), "utf8");
const budgetApiUpdateV1201 = await readFile(path.join(root, "app/api/budgets/[budgetId]/route.ts"), "utf8");
const dashboardV1201 = await readFile(path.join(root, "app/page.tsx"), "utf8");
const cssV1201 = await readFile(path.join(root, "app/globals.css"), "utf8");
const consolidationTestV1201 = await readFile(path.join(root, "demo/tests/consolidation-v1201.test.mjs"), "utf8");
const billingValidationTestV1201 = await readFile(path.join(root, "demo/tests/billing-validation-v1201.test.mjs"), "utf8");
for (const marker of ["manualItemAmountForYear", "manualIncluded", "automaticCategories", "candidate.costType === \"Compartido con otras cohortes\""]) if (!consolidationV1201.includes(marker)) fail(`Consolidación v12.0.1: falta ${marker}.`);
for (const marker of ["billingConfigurationIssues", "assertBillingConfiguration", "TUITION_DISTRIBUTION_INVALID", "INVALID_BILLING_CONFIGURATION"]) if (!billingValidationV1201.includes(marker)) fail(`Validación cobro v12.0.1: falta ${marker}.`);
for (const source of [budgetApiCreateV1201, budgetApiUpdateV1201]) if (!source.includes("assertBillingConfiguration")) fail("API v12.0.1: falta validación server-side de estructura de cobro.");
for (const marker of ["activeBudgets", '["En revisión", "Observado", "Aprobado"]', "Presupuestos activos"]) if (!dashboardV1201.includes(marker)) fail(`Dashboard v12.0.1: falta ${marker}.`);
if (!cssV1201.includes('html[data-theme="light"] .status-badge:not(')) fail("UI v12.0.1: falta corrección de contraste de badges neutrales en modo claro.");
for (const marker of ["se normaliza una sola vez", "periodicidad anual efectiva"]) if (!consolidationTestV1201.includes(marker)) fail(`Prueba consolidación v12.0.1: falta ${marker}.`);
for (const marker of ["debe cubrir todos los semestres y sumar 100%", "distribución 40/35/25 es válida"]) if (!billingValidationTestV1201.includes(marker)) fail(`Prueba validación cobro v12.0.1: falta ${marker}.`);


// v12.0.2: endurecimiento de coherencia de cohorte y periodos activos.
const cohortConsistencyV1202 = await readFile(path.join(root, "lib/validation/cohort-consistency.ts"), "utf8");
const budgetApiUpdateV1202 = await readFile(path.join(root, "app/api/budgets/[budgetId]/route.ts"), "utf8");
const workspaceV1202 = await readFile(path.join(root, "features/budgets/components/BudgetWorkspace.tsx"), "utf8");
const cohortTestV1202 = await readFile(path.join(root, "demo/tests/cohort-consistency-v1202.test.mjs"), "utf8");
for (const marker of ["ENROLLMENT_DISCOUNT_EXCEEDS_ACTIVE", "DISCOUNT_RANGE_INVALID", "SHARED_COURSE_OUTSIDE_HORIZON", "SHARED_COURSE_PARTICIPANTS_INVALID", "SHARED_COURSE_PROGRAM_MISSING"]) if (!cohortConsistencyV1202.includes(marker)) fail(`Coherencia v12.0.2: falta ${marker}.`);
for (const marker of ["assertCohortConsistency", 'participantProgramIds: z.array(z.string().min(1)).min(2)']) if (!budgetApiUpdateV1202.includes(marker)) fail(`API v12.0.2: falta ${marker}.`);
if (!workspaceV1202.includes("activePeriods={result.periods}")) fail("UI v12.0.2: los selectores de periodo deben restringirse a periodos activos.");
for (const marker of ["bloquea descuentos de matrícula", "rangos de descuento invertidos", "economía de escala exige dos programas", "fuera del horizonte académico"]) if (!cohortTestV1202.includes(marker)) fail(`Prueba v12.0.2: falta ${marker}.`);


// v12.1.0: design system light-first consolidado.
const shellV1210 = await readFile(path.join(root, "components/AppShell.tsx"), "utf8");
const cssV1210 = await readFile(path.join(root, "app/globals.css"), "utf8");
const dashboardV1210 = await readFile(path.join(root, "app/page.tsx"), "utf8");
for (const marker of ["brand-mark", "global-search", "nav-section-label", "sidebar-product-card", 'useState<"dark" | "light">("light")']) if (!shellV1210.includes(marker)) fail(`UI v12.1.0: falta ${marker}.`);
for (const marker of ["v12.1.0 · UTEM Finance Light", "kpi-grid-five", "executive-analytics-grid", "status-donut", "premium-dashboard-grid"]) if (!cssV1210.includes(marker)) fail(`CSS v12.1.0: falta ${marker}.`);
for (const marker of ["Ingresos consolidados", "Egresos normalizados", "Pendientes de gestión", "Presupuestos recientes"]) if (!dashboardV1210.includes(marker)) fail(`Dashboard v12.1.0: falta ${marker}.`);


// v12.1.0: seguridad SQL parametrizada integrada en CI.
const sqlAuditV1210 = await readFile(path.join(root, "scripts/sql-safety-audit.mjs"), "utf8");
for (const marker of ["allowedInterpolations", "field: \"email\" | \"id\"", "assignments.join", "Auditoría SQL correcta"]) if (!sqlAuditV1210.includes(marker)) fail(`Seguridad SQL v12.1.0: falta ${marker}.`);


// v12.1.1: graduación, docencia directa y secciones por cohorte.
const curriculumV1211 = await readFile(path.join(root, "lib/curriculum/budget-load.ts"), "utf8");
const curriculumEditorV1211 = await readFile(path.join(root, "features/programs/components/CurriculumEditor.tsx"), "utf8");
const curriculumImportV1211 = await readFile(path.join(root, "lib/import/curriculum-file-import.ts"), "utf8");
const curriculumRulesTestV1211 = await readFile(path.join(root, "demo/tests/curriculum-graduation-v1211.test.mjs"), "utf8");
const curriculumSimulationV1211 = await readFile(path.join(root, "demo/tests/curriculum-graduation-simulation-v1211.test.mjs"), "utf8");
for (const marker of ["GRADUACION", "curriculumCourseSectionsForBudget", "graduationSectionsFollowStudents", "curriculumSectionOverrides"]) if (!curriculumV1211.includes(marker)) fail(`Curriculum v12.1.1: falta ${marker}.`);
for (const marker of ["Graduación / Tesis / AFE", "Horas docencia directa", "horas autónomas no se consideran"]) if (!curriculumEditorV1211.includes(marker)) fail(`Editor curricular v12.1.1: falta ${marker}.`);
for (const marker of ["actividad formativa equivalente", "GRADUACION", "autonomousWeeklyHours: 0"]) if (!curriculumImportV1211.includes(marker)) fail(`Importador curricular v12.1.1: falta ${marker}.`);
if (!curriculumRulesTestV1211.includes("tesis doctoral crea una sección por estudiante activo")) fail("Pruebas v12.1.1: falta batería determinística de graduación.");
if (!curriculumSimulationV1211.includes("2500 cohortes")) fail("Pruebas v12.1.1: falta simulación masiva curricular.");

if (failures.length) {
  for (const message of failures) console.error(`ERROR: ${message}`);
  process.exit(1);
}

console.log(`Auditoría de código correcta${warnings.length ? `, con ${warnings.length} advertencia(s)` : ""}.`);

if (institutionalXlsxV1108.includes("LET(costosFijos") || institutionalXlsxV1108.includes("@LET") || institutionalXlsxV1108.includes("_xludf.LET")) fail("XLSX v13.0.9: el punto de equilibrio no debe depender de LET/@.");
