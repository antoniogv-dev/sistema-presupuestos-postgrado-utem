import { ProgramType } from "@prisma/client";
import { z } from "zod";
import { apiError, hasAnyAccess, requireApiIdentity } from "@/lib/auth/api-access";
import { d1Id, d1Json, runD1Batch } from "@/lib/database/d1-atomic";
import { getPrismaClient } from "@/lib/database/prisma";
import { d1Database } from "@/lib/runtime-env";
import { assertCohortSchema } from "@/lib/database/cohort-schema";
import { hasExistingImportCohort } from "@/lib/import/import-cohort-identity";
import { assertBillingConfiguration } from "@/lib/validation/billing-config";

const annualOverrideSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  directTeachingHourValue: z.number().nonnegative(),
  synchronousTeachingHourValue: z.number().nonnegative().default(0),
  asynchronousTeachingHourValue: z.number().nonnegative().default(0),
  maintenanceScholarshipMonthlyValue: z.number().int().nonnegative().default(0),
  annualEnrollmentFee: z.number().int().nonnegative(),
  annualTuition: z.number().int().positive(),
  thesisGuidancePerGraduatingStudent: z.number().int().nonnegative(),
  annualDirection: z.number().int().nonnegative(),
  directionProrated: z.boolean().default(false),
  directionAllocationRate: z.number().min(0).max(1).default(1),
  annualAssistance: z.number().int().nonnegative(),
  assistanceProrated: z.boolean().default(false),
  assistanceAllocationRate: z.number().min(0).max(1).default(1),
  annualOtherNonAcademicHonoraria: z.number().int().nonnegative(),
  otherNonAcademicProrated: z.boolean().default(false),
  otherNonAcademicAllocationRate: z.number().min(0).max(1).default(1),
  annualOperational: z.number().int().nonnegative(),
  annualSoftware: z.number().int().nonnegative(),
  annualDiffusion: z.number().int().nonnegative(),
  annualCongressesInternships: z.number().int().nonnegative(),
  annualBooksPublications: z.number().int().nonnegative(),
  annualTravelFreight: z.number().int().nonnegative(),
  annualPerDiem: z.number().int().nonnegative(),
  annualFoodBeverages: z.number().int().nonnegative(),
  annualOtherCosts: z.number().int().nonnegative(),
  centralOverheadRate: z.number().min(0).max(1).default(0),
  facultyOverheadRate: z.number().min(0).max(1).default(0),
});

const createSchema = z.object({
  rejectDuplicateImportCohort: z.boolean().default(false),
  revisionOfBudgetId: z.string().min(1).optional(),
  historicalCostCenters: z.record(z.string().regex(/^20\d{2}$/),z.object({code:z.string().trim().min(1).max(80),evidence:z.string().trim().min(1).max(500)})).optional(),
  programId: z.string().min(1),
  cohortName: z.string().trim().min(3),
  startYear: z.number().int().min(2000).max(2100),
  startSemester: z.union([z.literal(1), z.literal(2)]),
  durationSemesters: z.number().int().min(2).max(8),
  initialStudents: z.number().int().min(0),
  facultyOverheadRate: z.number().min(0).max(1),
  enrollmentRecognitionRate: z.number().min(0).max(1).default(0),
  tuitionPricingMode: z.enum(["ANNUAL_LEGACY", "PROGRAM_TOTAL"]).default("ANNUAL_LEGACY"),
  enrollmentBillingMode: z.enum(["ANNUAL", "SINGLE_SPECIAL", "SEMESTER"]).default("ANNUAL"),
  programTotalTuition: z.number().int().nonnegative().default(0),
  singleEnrollmentFee: z.number().int().nonnegative().default(0),
  semesterEnrollmentFee: z.number().int().nonnegative().default(0),
  tuitionInstallments: z.number().int().min(1).max(120).default(1),
  tuitionDistributionMode: z.enum(["PROPORTIONAL", "CUSTOM"]).default("PROPORTIONAL"),
  tuitionSemesterDistribution: z.array(z.number().min(0).max(1)).max(8).default([]),
  curriculumSectionOverrides: z.record(z.string(), z.number().int().min(0).max(500)).default({}),
  badDebtRate: z.number().min(0).max(1).optional().nullable(),
  programVersionLabel: z.string().trim().min(1).max(80).optional(),
  scholarshipsEnabled: z.boolean().optional(),
  deliveryModality: z.enum(["PRESENCIAL", "SEMIPRESENCIAL", "E_LEARNING"]).default("PRESENCIAL"),
  annualOverrides: z.array(annualOverrideSchema).max(20).optional(),
  authorizedInitialCarryover: z.number().int(),
  includeAuthorizedCarryover: z.boolean().default(true),
  normalizeSharedCosts: z.boolean().default(true),
  alertPotentialDuplicates: z.boolean().default(true),
  appliedTemplateId: z.string().nullable().optional(),
  appliedTemplateVersion: z.number().int().nullable().optional(),
  notes: z.string().optional(),
  responsibleId: z.string().min(1),
});

function json(value: unknown) {
  return JSON.parse(JSON.stringify(value, (_, item) => typeof item === "bigint" ? item.toString() : item));
}

function isAcademic(type: ProgramType): boolean {
  return type === ProgramType.DOCTORADO || type === ProgramType.MAGISTER_ACADEMICO;
}

function appendAnnualOverrides(
  statements: D1PreparedStatement[],
  budgetId: string,
  annualOverrides: z.infer<typeof annualOverrideSchema>[],
) {
  const database = d1Database();
  for (const item of annualOverrides) {
    statements.push(database.prepare(`
      INSERT INTO "BudgetAnnualOverride" (
        "id", "budgetId", "year", "directTeachingHourValue", "synchronousTeachingHourValue", "asynchronousTeachingHourValue", "maintenanceScholarshipMonthlyValue", "annualEnrollmentFee", "annualTuition",
        "thesisGuidancePerGraduatingStudent", "annualDirection", "directionProrated",
        "directionAllocationRate", "annualAssistance", "assistanceProrated",
        "assistanceAllocationRate", "annualOtherNonAcademicHonoraria", "otherNonAcademicProrated",
        "otherNonAcademicAllocationRate", "annualOperational", "annualSoftware", "annualDiffusion",
        "annualCongressesInternships", "annualBooksPublications", "annualTravelFreight", "annualPerDiem",
        "annualFoodBeverages", "annualOtherCosts", "centralOverheadRate", "facultyOverheadRate"
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      d1Id("annual-override"), budgetId, item.year, item.directTeachingHourValue,
      item.synchronousTeachingHourValue, item.asynchronousTeachingHourValue, item.maintenanceScholarshipMonthlyValue,
      item.annualEnrollmentFee, item.annualTuition, item.thesisGuidancePerGraduatingStudent, item.annualDirection,
      item.directionProrated ? 1 : 0, item.directionAllocationRate, item.annualAssistance,
      item.assistanceProrated ? 1 : 0, item.assistanceAllocationRate,
      item.annualOtherNonAcademicHonoraria, item.otherNonAcademicProrated ? 1 : 0,
      item.otherNonAcademicAllocationRate, item.annualOperational, item.annualSoftware, item.annualDiffusion,
      item.annualCongressesInternships, item.annualBooksPublications, item.annualTravelFreight, item.annualPerDiem,
      item.annualFoodBeverages, item.annualOtherCosts, item.centralOverheadRate, item.facultyOverheadRate,
    ));
  }
}

export async function GET(request: Request) {
  try {
    await requireApiIdentity(request);
    await assertCohortSchema();
    const budgets = await getPrismaClient().cohortBudget.findMany({
      where: { deletedAt: null },
      include: {
        program: { include: { annualTuitions: { orderBy: { year: "asc" } }, curriculumCourses: { orderBy: [{ semester: "asc" }, { position: "asc" }] } } },
        appliedTemplate: true,
        responsible: { select: { id: true, name: true, email: true } },
        semesterPeriods: { include: { parameters: true }, orderBy: { position: "asc" } },
        discounts: true,
        externalIncome: true,
        items: true,
        annualOverrides: { orderBy: { year: "asc" } },
        sharedCourses: { orderBy: [{ year: "asc" }, { semester: "asc" }] },
        versions: { orderBy: { number: "desc" }, take: 1 },
        workflowEvents: { include: { user: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
      },
      orderBy: { updatedAt: "desc" },
    });
    return Response.json(json(budgets));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const identity = await requireApiIdentity(request);
    if (!hasAnyAccess(identity, ["CREADOR", "GESTOR"])) throw new Error("FORBIDDEN");
    const input = createSchema.parse(await request.json());
    await assertCohortSchema();
    const prisma = getPrismaClient();
    const program = await prisma.program.findUnique({
      where: { id: input.programId },
      select: { id: true, code: true, type: true, versionLabel: true },
    });
    if (!program) throw new Error("NOT_FOUND");
    if (input.rejectDuplicateImportCohort) {
      const records = await prisma.cohortBudget.findMany({
        where: { programId: input.programId, startYear: input.startYear, startSemester: input.startSemester, deletedAt: null },
        select: { programId: true, startYear: true, startSemester: true, status: true, deletedAt: true },
      });
      if (hasExistingImportCohort(records, input)) {
        return Response.json({ error: "Ya existe una cohorte para este programa y período." }, { status: 409 });
      }
    }
    const cohortPrefix = input.cohortName.trim().split(/[\s·|/]+/)[0]?.toUpperCase() ?? "";
    if (cohortPrefix) {
      const programCodes = await prisma.program.findMany({ select: { id: true, code: true } });
      const prefixProgram = programCodes.find((candidate) => candidate.code.toUpperCase() === cohortPrefix);
      if (prefixProgram && prefixProgram.id !== program.id) throw new Error("COHORT_PROGRAM_MISMATCH");
    }
    if (input.appliedTemplateId) {
      const template = await prisma.budgetTemplate.findUnique({
        where: { id: input.appliedTemplateId },
        select: { programType: true, programId: true, active: true },
      });
      if (!template || !template.active || template.programType !== program.type || (template.programId && template.programId !== program.id)) {
        throw new Error("TEMPLATE_PROGRAM_MISMATCH");
      }
    }

    const effectiveInput = {
      ...input,
      facultyOverheadRate: isAcademic(program.type) ? 0 : input.facultyOverheadRate,
      enrollmentRecognitionRate: input.enrollmentRecognitionRate ?? 0,
      tuitionPricingMode: input.tuitionPricingMode ?? "ANNUAL_LEGACY",
      enrollmentBillingMode: input.enrollmentBillingMode ?? "ANNUAL",
      programTotalTuition: input.programTotalTuition ?? 0,
      singleEnrollmentFee: input.singleEnrollmentFee ?? 0,
      semesterEnrollmentFee: input.semesterEnrollmentFee ?? 0,
      tuitionInstallments: input.tuitionInstallments ?? 1,
      tuitionDistributionMode: input.tuitionDistributionMode ?? "PROPORTIONAL",
      tuitionSemesterDistribution: input.tuitionSemesterDistribution ?? [],
      curriculumSectionOverrides: input.curriculumSectionOverrides ?? {},
      badDebtRate: input.badDebtRate ?? null,
      programVersionLabel: input.programVersionLabel?.trim() || program.versionLabel || "1",
      scholarshipsEnabled: input.scholarshipsEnabled ?? (program.type !== ProgramType.MAGISTER_PROFESIONAL),
      deliveryModality: input.deliveryModality ?? "PRESENCIAL",
    };
    assertBillingConfiguration({
      tuitionPricingMode: effectiveInput.tuitionPricingMode,
      programTotalTuition: effectiveInput.programTotalTuition,
      tuitionInstallments: effectiveInput.tuitionInstallments,
      tuitionDistributionMode: effectiveInput.tuitionDistributionMode,
      tuitionSemesterDistribution: effectiveInput.tuitionSemesterDistribution,
      durationSemesters: effectiveInput.durationSemesters,
    });
    const budgetId = d1Id("budget");
    let cohortId = d1Id("cohort");
    let cohortRevision = 1;
    let legacyCohortIdentity=false;
    let historicalCostCenters:unknown=input.historicalCostCenters??{};
    if (input.revisionOfBudgetId) {
      const source = await prisma.cohortBudget.findFirst({where:{id:input.revisionOfBudgetId,deletedAt:null}});
      if(!source || !source.cohortId || source.programId!==input.programId || source.startYear!==input.startYear || source.startSemester!==input.startSemester || source.status==="REEMPLAZADO") {
        return Response.json({error:"La revisión debe pertenecer a una cohorte existente del mismo programa e inicio."},{status:409});
      }
      cohortId=source.cohortId;
      legacyCohortIdentity=source.legacyCohortIdentity;
      let previous={};try{previous=JSON.parse(source.historicalCostCenters);}catch{/* No se presume un centro histórico. */}
      historicalCostCenters={...previous,...input.historicalCostCenters};
      const latest=await prisma.cohortBudget.aggregate({where:{cohortId},_max:{cohortRevision:true}});
      cohortRevision=(latest._max.cohortRevision??0)+1;
    }
    const versionId = d1Id("budget-version");
    const database = d1Database();
    const statements: D1PreparedStatement[] = [
      database.prepare(`
        INSERT INTO "CohortBudget" (
          "id", "programId", "cohortName", "startYear", "startSemester", "durationSemesters",
          "initialStudents", "status", "workflowStage", "facultyOverheadRate",
          "enrollmentRecognitionRate", "tuitionPricingMode", "enrollmentBillingMode", "programTotalTuition",
          "singleEnrollmentFee", "semesterEnrollmentFee", "tuitionInstallments", "tuitionDistributionMode", "tuitionSemesterDistribution", "curriculumSectionOverrides",
          "badDebtRate", "programVersionLabel", "scholarshipsEnabled", "deliveryModality",
          "authorizedInitialCarryover", "includeAuthorizedCarryover", "normalizeSharedCosts",
          "alertPotentialDuplicates", "appliedTemplateId", "appliedTemplateVersion", "notes",
          "responsibleId", "cohortId", "cohortRevision", "historicalCostCenters", "legacyCohortIdentity", "createdAt", "updatedAt"
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'BORRADOR', 'GESTION', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      `).bind(
        budgetId, effectiveInput.programId, effectiveInput.cohortName, effectiveInput.startYear,
        effectiveInput.startSemester, effectiveInput.durationSemesters, effectiveInput.initialStudents,
        effectiveInput.facultyOverheadRate, effectiveInput.enrollmentRecognitionRate, effectiveInput.tuitionPricingMode,
        effectiveInput.enrollmentBillingMode, effectiveInput.programTotalTuition, effectiveInput.singleEnrollmentFee,
        effectiveInput.semesterEnrollmentFee, effectiveInput.tuitionInstallments, effectiveInput.tuitionDistributionMode,
        d1Json(effectiveInput.tuitionSemesterDistribution), d1Json(effectiveInput.curriculumSectionOverrides), effectiveInput.badDebtRate,
        effectiveInput.programVersionLabel, effectiveInput.scholarshipsEnabled ? 1 : 0, effectiveInput.deliveryModality,
        effectiveInput.authorizedInitialCarryover, effectiveInput.includeAuthorizedCarryover ? 1 : 0,
        effectiveInput.normalizeSharedCosts ? 1 : 0, effectiveInput.alertPotentialDuplicates ? 1 : 0,
        effectiveInput.appliedTemplateId ?? null, effectiveInput.appliedTemplateVersion ?? null,
        effectiveInput.notes ?? null, effectiveInput.responsibleId, cohortId, cohortRevision, d1Json(historicalCostCenters), legacyCohortIdentity?1:0,
      ),
    ];
    appendAnnualOverrides(statements, budgetId, effectiveInput.annualOverrides ?? []);
    statements.push(
      database.prepare(`
        INSERT INTO "BudgetVersion" ("id", "budgetId", "number", "status", "snapshot", "changeNote", "createdAt")
        VALUES (?, ?, 1, 'BORRADOR', ?, 'Creación inicial', CURRENT_TIMESTAMP)
      `).bind(versionId, budgetId, d1Json({...effectiveInput,cohortId,cohortRevision,legacyCohortIdentity,historicalCostCenters})),
      database.prepare(`
        INSERT INTO "AuditLog" ("id", "userId", "budgetId", "versionId", "entity", "entityId", "action", "newValue", "createdAt")
        VALUES (?, ?, ?, ?, 'CohortBudget', ?, 'CREATE', ?, CURRENT_TIMESTAMP)
      `).bind(d1Id("audit"), identity.userId, budgetId, versionId, budgetId, d1Json({...effectiveInput,cohortId,cohortRevision,legacyCohortIdentity,historicalCostCenters})),
    );
    await runD1Batch(statements);

    const created = await prisma.cohortBudget.findUnique({
      where: { id: budgetId },
      include: {
        program: { include: { annualTuitions: { orderBy: { year: "asc" } }, curriculumCourses: { orderBy: [{ semester: "asc" }, { position: "asc" }] } } },
        annualOverrides: { orderBy: { year: "asc" } },
        sharedCourses: { orderBy: [{ year: "asc" }, { semester: "asc" }] },
        versions: { orderBy: { number: "desc" }, take: 1 },
      },
    });
    return Response.json(json(created), { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
