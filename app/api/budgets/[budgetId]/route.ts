import { BudgetStatus, ProgramType } from "@prisma/client";
import { z } from "zod";
import { apiError, hasAccess, requireApiIdentity } from "@/lib/auth/api-access";
import { d1Id, d1Json, runD1Batch } from "@/lib/database/d1-atomic";
import { getPrismaClient } from "@/lib/database/prisma";
import { d1Database } from "@/lib/runtime-env";
import { assertCohortSchema } from "@/lib/database/cohort-schema";
import { assertBillingConfiguration } from "@/lib/validation/billing-config";
import { assertCohortConsistency } from "@/lib/validation/cohort-consistency";

const semesterSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  semester: z.union([z.literal(1), z.literal(2)]),
  position: z.number().int().min(0),
  activeStudents: z.number().int().min(0),
  graduatingStudents: z.number().int().min(0),
  directTeachingHours: z.number().min(0),
  synchronousTeachingHours: z.number().min(0).default(0),
  asynchronousTeachingHours: z.number().min(0).default(0),
  replacementTeachingHours: z.number().min(0),
  electiveSubjects: z.number().int().min(0).default(0),
  electiveSections: z.number().int().min(0).default(0),
  specializedCourses: z.number().int().min(0).default(0),
  specializedSections: z.number().int().min(0).default(0),
  internalTuitionScholarshipStudents: z.number().int().min(0).default(0),
  internalTuitionScholarshipCoverage: z.number().min(0).max(1).default(1),
  maintenanceScholarshipStudents: z.number().int().min(0).default(0),
  maintenanceScholarshipMonths: z.number().int().min(0).default(0),
  notes: z.string().nullable().optional(),
});
const discountSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  target: z.enum(["TUITION", "ENROLLMENT"]).default("TUITION"),
  percentage: z.number().min(0).max(1),
  students: z.number().int().min(0),
  startYear: z.number().int(),
  startSemester: z.union([z.literal(1), z.literal(2)]),
  endYear: z.number().int(),
  endSemester: z.union([z.literal(1), z.literal(2)]),
  note: z.string().optional(),
  originTemplateItemKey: z.string().optional(),
});
const incomeSchema = z.object({
  id: z.string().optional(),
  type: z.string().min(1),
  description: z.string().min(1),
  year: z.number().int(),
  semester: z.union([z.literal(1), z.literal(2)]),
  students: z.number().int().min(0),
  amountPerStudent: z.number().int().min(0),
  source: z.string(),
  note: z.string().optional(),
  originTemplateItemKey: z.string().optional(),
});
const itemSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  description: z.string(),
  category: z.string().min(1),
  year: z.number().int(),
  semester: z.union([z.literal(1), z.literal(2)]).optional(),
  amount: z.number().int().min(0),
  costType: z.enum(["Único de esta versión", "Compartido con otras cohortes"]),
  periodicity: z.enum(["Único", "Semestral", "Anual"]),
  note: z.string().optional(),
  originTemplateItemKey: z.string().optional(),
});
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
const sharedCourseSchema = z.object({
  id: z.string().optional(),
  courseName: z.string().trim().min(2),
  year: z.number().int().min(2000).max(2100),
  semester: z.union([z.literal(1), z.literal(2)]),
  teachingMode: z.enum(["PRESENCIAL", "SINCRONICA", "ASINCRONICA"]),
  hours: z.number().min(0),
  participantProgramIds: z.array(z.string().min(1)).min(2),
  allocationRate: z.number().min(0).max(1),
  note: z.string().optional(),
});
const updateSchema = z.object({
  historicalCostCenters: z.record(z.string().regex(/^20\d{2}$/),z.object({code:z.string().trim().min(1).max(80),evidence:z.string().trim().min(1).max(500)})).optional(),
  programId: z.string().min(1).optional(),
  cohortName: z.string().trim().min(3).optional(),
  startYear: z.number().int().min(2000).max(2100).optional(),
  startSemester: z.union([z.literal(1), z.literal(2)]).optional(),
  durationSemesters: z.number().int().min(2).max(8).optional(),
  initialStudents: z.number().int().min(0).optional(),
  facultyOverheadRate: z.number().min(0).max(1).optional(),
  enrollmentRecognitionRate: z.number().min(0).max(1).optional(),
  tuitionPricingMode: z.enum(["ANNUAL_LEGACY", "PROGRAM_TOTAL"]).optional(),
  enrollmentBillingMode: z.enum(["ANNUAL", "SINGLE_SPECIAL", "SEMESTER"]).optional(),
  programTotalTuition: z.number().int().nonnegative().optional(),
  singleEnrollmentFee: z.number().int().nonnegative().optional(),
  semesterEnrollmentFee: z.number().int().nonnegative().optional(),
  tuitionInstallments: z.number().int().min(1).max(120).optional(),
  tuitionDistributionMode: z.enum(["PROPORTIONAL", "CUSTOM"]).optional(),
  tuitionSemesterDistribution: z.array(z.number().min(0).max(1)).max(8).optional(),
  curriculumSectionOverrides: z.record(z.string(), z.number().int().min(0).max(500)).optional(),
  badDebtRate: z.number().min(0).max(1).optional().nullable(),
  programVersionLabel: z.string().trim().min(1).max(80).optional(),
  scholarshipsEnabled: z.boolean().optional(),
  deliveryModality: z.enum(["PRESENCIAL", "SEMIPRESENCIAL", "E_LEARNING"]).optional(),
  annualOverrides: z.array(annualOverrideSchema).max(20).optional(),
  authorizedInitialCarryover: z.number().int().optional(),
  includeAuthorizedCarryover: z.boolean().optional(),
  normalizeSharedCosts: z.boolean().optional(),
  alertPotentialDuplicates: z.boolean().optional(),
  appliedTemplateId: z.string().nullable().optional(),
  appliedTemplateVersion: z.number().int().nullable().optional(),
  notes: z.string().nullable().optional(),
  changeNote: z.string().trim().max(500).optional(),
  semesters: z.array(semesterSchema).max(8).optional(),
  discounts: z.array(discountSchema).optional(),
  externalIncome: z.array(incomeSchema).optional(),
  items: z.array(itemSchema).optional(),
  sharedCourses: z.array(sharedCourseSchema).optional(),
});

function json(value: unknown) {
  return JSON.parse(JSON.stringify(value, (_, item) => typeof item === "bigint" ? item.toString() : item));
}
function isAcademic(type: ProgramType) {
  return type === ProgramType.DOCTORADO || type === ProgramType.MAGISTER_ACADEMICO;
}

function numberArrayFromStoredJson(value: string | null | undefined): number[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((item) => Number(item)).filter(Number.isFinite) : [];
  } catch {
    return [];
  }
}
function stringArrayFromStoredJson(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean);
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((item) => String(item)).filter(Boolean) : [];
  } catch {
    return [];
  }
}
type D1BindValue = string | number | null;

const includeAll = {
  program: { include: { annualTuitions: { orderBy: { year: "asc" as const } }, curriculumCourses: { orderBy: [{ semester: "asc" as const }, { position: "asc" as const }] } } },
  appliedTemplate: true,
  responsible: { select: { id: true, name: true, email: true } },
  semesterPeriods: { include: { parameters: true }, orderBy: { position: "asc" as const } },
  discounts: true,
  externalIncome: true,
  items: true,
  annualOverrides: { orderBy: { year: "asc" as const } },
  sharedCourses: { orderBy: [{ year: "asc" as const }, { semester: "asc" as const }] },
  versions: { orderBy: { number: "desc" as const } },
  approvals: { orderBy: { createdAt: "desc" as const } },
  workflowEvents: {
    include: { user: { select: { name: true } } },
    orderBy: { createdAt: "asc" as const },
  },
};

export async function GET(request: Request, context: { params: Promise<{ budgetId: string }> }) {
  try {
    await requireApiIdentity(request);
    await assertCohortSchema();
    const { budgetId } = await context.params;
    const budget = await getPrismaClient().cohortBudget.findFirst({
      where: { id: budgetId, deletedAt: null },
      include: includeAll,
    });
    if (!budget) throw new Error("NOT_FOUND");
    return Response.json(json(budget));
  } catch (error) {
    return apiError(error);
  }
}

export async function PUT(request: Request, context: { params: Promise<{ budgetId: string }> }) {
  try {
    const identity = await requireApiIdentity(request);
    if (!hasAccess(identity, "GESTOR")) throw new Error("FORBIDDEN");
    const { budgetId } = await context.params;
    const input = updateSchema.parse(await request.json());
    await assertCohortSchema();
    const prisma = getPrismaClient();
    const current = await prisma.cohortBudget.findFirst({
      where: { id: budgetId, deletedAt: null },
      include: {
        program: { select: { type: true } },
        versions: { orderBy: { number: "desc" }, take: 1 },
        semesterPeriods: { include: { parameters: true }, orderBy: { position: "asc" } },
        discounts: true,
        sharedCourses: true,
      },
    });
    if (!current) throw new Error("NOT_FOUND");
    if (current.workflowStage !== "GESTION" || current.status === "APROBADO") throw new Error("INVALID_STAGE");

    if (input.programId && input.programId !== current.programId) throw new Error("PROGRAM_IMMUTABLE");
    if(current.cohortId&&((input.startYear!==undefined&&input.startYear!==current.startYear)||(input.startSemester!==undefined&&input.startSemester!==current.startSemester))){
      const siblings=await prisma.cohortBudget.count({where:{cohortId:current.cohortId}});
      if(siblings>1)return Response.json({error:"No cambie el inicio de una cohorte con varias revisiones. Cree una apertura independiente o solicite corrección de identidad."},{status:409});
    }
    const effectiveProgram = current.program;

    const { programId: ignoredProgramId, semesters, discounts, externalIncome, items, annualOverrides, sharedCourses, changeNote, ...header } = input;
    void ignoredProgramId;
    const effectiveCohortName = header.cohortName ?? current.cohortName;
    const cohortPrefix = effectiveCohortName.trim().split(/[\s·|/]+/)[0]?.toUpperCase() ?? "";
    if (cohortPrefix) {
      const programCodes = await prisma.program.findMany({ select: { id: true, code: true } });
      const prefixProgram = programCodes.find((program) => program.code.toUpperCase() === cohortPrefix);
      if (prefixProgram && prefixProgram.id !== current.programId) throw new Error("COHORT_PROGRAM_MISMATCH");
    }
    if (header.appliedTemplateId) {
      const template = await prisma.budgetTemplate.findUnique({
        where: { id: header.appliedTemplateId },
        select: { programType: true, programId: true, active: true },
      });
      if (!template || !template.active || template.programType !== effectiveProgram.type || (template.programId && template.programId !== current.programId)) {
        throw new Error("TEMPLATE_PROGRAM_MISMATCH");
      }
    }
    assertBillingConfiguration({
      tuitionPricingMode: header.tuitionPricingMode ?? current.tuitionPricingMode,
      programTotalTuition: header.programTotalTuition ?? Number(current.programTotalTuition),
      tuitionInstallments: header.tuitionInstallments ?? current.tuitionInstallments,
      tuitionDistributionMode: header.tuitionDistributionMode ?? current.tuitionDistributionMode,
      tuitionSemesterDistribution: header.tuitionSemesterDistribution ?? numberArrayFromStoredJson(current.tuitionSemesterDistribution),
      durationSemesters: header.durationSemesters ?? current.durationSemesters,
    });
    const effectiveSemesters = semesters ?? current.semesterPeriods.map((period) => ({
      year: period.year,
      semester: period.semester as 1 | 2,
      position: period.position,
      activeStudents: period.parameters?.activeStudents ?? 0,
      graduatingStudents: period.parameters?.graduatingStudents ?? 0,
      directTeachingHours: Number(period.parameters?.directTeachingHours ?? 0),
      synchronousTeachingHours: Number(period.parameters?.synchronousTeachingHours ?? 0),
      asynchronousTeachingHours: Number(period.parameters?.asynchronousTeachingHours ?? 0),
      replacementTeachingHours: Number(period.parameters?.replacementTeachingHours ?? 0),
      electiveSubjects: period.parameters?.electiveSubjects ?? 0,
      electiveSections: period.parameters?.electiveSections ?? 0,
      specializedCourses: period.parameters?.specializedCourses ?? 0,
      specializedSections: period.parameters?.specializedSections ?? 0,
      internalTuitionScholarshipStudents: period.parameters?.internalTuitionScholarshipStudents ?? 0,
      internalTuitionScholarshipCoverage: Number(period.parameters?.internalTuitionScholarshipCoverage ?? 1),
      maintenanceScholarshipStudents: period.parameters?.maintenanceScholarshipStudents ?? 0,
      maintenanceScholarshipMonths: period.parameters?.maintenanceScholarshipMonths ?? 0,
      notes: period.parameters?.notes ?? null,
    }));
    const effectiveDiscounts = discounts ?? current.discounts.map((discount) => ({
      name: discount.name,
      target: discount.target === "ENROLLMENT" ? "ENROLLMENT" as const : "TUITION" as const,
      percentage: Number(discount.percentage),
      students: discount.students,
      startYear: discount.startYear,
      startSemester: discount.startSemester as 1 | 2,
      endYear: discount.endYear,
      endSemester: discount.endSemester as 1 | 2,
      note: discount.note ?? undefined,
      originTemplateItemKey: discount.originTemplateItemKey ?? undefined,
    }));
    const effectiveSharedCourses = sharedCourses ?? current.sharedCourses.map((rule) => ({
      courseName: rule.courseName,
      year: rule.year,
      semester: rule.semester as 1 | 2,
      teachingMode: rule.teachingMode as "PRESENCIAL" | "SINCRONICA" | "ASINCRONICA",
      hours: Number(rule.hours),
      participantProgramIds: stringArrayFromStoredJson(rule.participantProgramIds),
      allocationRate: Number(rule.allocationRate),
      note: rule.note ?? undefined,
    }));
    assertCohortConsistency({
      programId: current.programId,
      startYear: header.startYear ?? current.startYear,
      startSemester: (header.startSemester ?? current.startSemester) as 1 | 2,
      durationSemesters: header.durationSemesters ?? current.durationSemesters,
      scholarshipsEnabled: header.scholarshipsEnabled ?? current.scholarshipsEnabled,
      semesters: effectiveSemesters,
      discounts: effectiveDiscounts,
      sharedCourses: effectiveSharedCourses,
    });
    const nextVersion = (current.versions[0]?.number ?? 0) + 1;
    const nextStatus = current.status === BudgetStatus.OBSERVADO ? BudgetStatus.BORRADOR : current.status;
    const database = d1Database();
    const statements: D1PreparedStatement[] = [];
    const assignments: string[] = [];
    const values: D1BindValue[] = [];
    const assign = (column: string, value: D1BindValue) => {
      assignments.push(`"${column}" = ?`);
      values.push(value);
    };

    if (header.cohortName !== undefined) assign("cohortName", header.cohortName);
    if (header.startYear !== undefined) assign("startYear", header.startYear);
    if (header.startSemester !== undefined) assign("startSemester", header.startSemester);
    if (header.durationSemesters !== undefined) assign("durationSemesters", header.durationSemesters);
    if (header.initialStudents !== undefined) assign("initialStudents", header.initialStudents);
    if (isAcademic(effectiveProgram.type)) assign("facultyOverheadRate", 0);
    else if (header.facultyOverheadRate !== undefined) assign("facultyOverheadRate", header.facultyOverheadRate);
    if (header.enrollmentRecognitionRate !== undefined) assign("enrollmentRecognitionRate", header.enrollmentRecognitionRate);
    if (header.tuitionPricingMode !== undefined) assign("tuitionPricingMode", header.tuitionPricingMode);
    if (header.enrollmentBillingMode !== undefined) assign("enrollmentBillingMode", header.enrollmentBillingMode);
    if (header.programTotalTuition !== undefined) assign("programTotalTuition", header.programTotalTuition);
    if (header.singleEnrollmentFee !== undefined) assign("singleEnrollmentFee", header.singleEnrollmentFee);
    if (header.semesterEnrollmentFee !== undefined) assign("semesterEnrollmentFee", header.semesterEnrollmentFee);
    if (header.tuitionInstallments !== undefined) assign("tuitionInstallments", header.tuitionInstallments);
    if (header.tuitionDistributionMode !== undefined) assign("tuitionDistributionMode", header.tuitionDistributionMode);
    if (header.tuitionSemesterDistribution !== undefined) assign("tuitionSemesterDistribution", d1Json(header.tuitionSemesterDistribution));
    if (header.curriculumSectionOverrides !== undefined) assign("curriculumSectionOverrides", d1Json(header.curriculumSectionOverrides));
    if (header.badDebtRate !== undefined) assign("badDebtRate", header.badDebtRate);
    if (header.programVersionLabel !== undefined) assign("programVersionLabel", header.programVersionLabel);
    if (header.scholarshipsEnabled !== undefined) assign("scholarshipsEnabled", header.scholarshipsEnabled ? 1 : 0);
    if (header.deliveryModality !== undefined) assign("deliveryModality", header.deliveryModality);
    if (header.authorizedInitialCarryover !== undefined) assign("authorizedInitialCarryover", header.authorizedInitialCarryover);
    if (header.includeAuthorizedCarryover !== undefined) assign("includeAuthorizedCarryover", header.includeAuthorizedCarryover ? 1 : 0);
    if (header.normalizeSharedCosts !== undefined) assign("normalizeSharedCosts", header.normalizeSharedCosts ? 1 : 0);
    if (header.alertPotentialDuplicates !== undefined) assign("alertPotentialDuplicates", header.alertPotentialDuplicates ? 1 : 0);
    if (header.appliedTemplateId !== undefined) assign("appliedTemplateId", header.appliedTemplateId);
    if (header.appliedTemplateVersion !== undefined) assign("appliedTemplateVersion", header.appliedTemplateVersion);
    if (header.notes !== undefined) assign("notes", header.notes);
    if (header.historicalCostCenters !== undefined) assign("historicalCostCenters", d1Json(header.historicalCostCenters));
    if (current.status === BudgetStatus.OBSERVADO) assign("status", BudgetStatus.BORRADOR);
    assignments.push('"updatedAt" = CURRENT_TIMESTAMP');

    statements.push(
      database.prepare(`UPDATE "CohortBudget" SET ${assignments.join(", ")} WHERE "id" = ?`)
        .bind(...values, budgetId),
    );

    if (semesters) {
      statements.push(database.prepare(`DELETE FROM "SemesterPeriod" WHERE "budgetId" = ?`).bind(budgetId));
      for (const semester of semesters) {
        const periodId = d1Id("semester");
        statements.push(
          database.prepare(`
            INSERT INTO "SemesterPeriod" ("id", "budgetId", "year", "semester", "position")
            VALUES (?, ?, ?, ?, ?)
          `).bind(periodId, budgetId, semester.year, semester.semester, semester.position),
          database.prepare(`
            INSERT INTO "SemesterParameters" (
              "id", "periodId", "activeStudents", "graduatingStudents", "directTeachingHours",
              "synchronousTeachingHours", "asynchronousTeachingHours", "replacementTeachingHours", "electiveSubjects", "electiveSections", "specializedCourses",
              "specializedSections", "internalTuitionScholarshipStudents", "internalTuitionScholarshipCoverage",
              "maintenanceScholarshipStudents", "maintenanceScholarshipMonths", "notes"
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            d1Id("semester-parameters"),
            periodId,
            semester.activeStudents,
            semester.graduatingStudents,
            semester.directTeachingHours,
            semester.synchronousTeachingHours,
            semester.asynchronousTeachingHours,
            semester.replacementTeachingHours,
            semester.electiveSubjects,
            semester.electiveSections,
            semester.specializedCourses,
            semester.specializedSections,
            semester.internalTuitionScholarshipStudents,
            semester.internalTuitionScholarshipCoverage,
            semester.maintenanceScholarshipStudents,
            semester.maintenanceScholarshipMonths,
            semester.notes ?? null,
          ),
        );
      }
    }

    if (discounts) {
      statements.push(
        database.prepare(`DELETE FROM "CohortDiscount" WHERE "budgetId" = ?`).bind(budgetId),
        database.prepare(`
          INSERT OR IGNORE INTO "DiscountType" ("id", "name", "active")
          VALUES ('discount-configurable', 'Descuento configurable', 1)
        `),
      );
      for (const discount of discounts) {
        statements.push(
          database.prepare(`
            INSERT INTO "CohortDiscount" (
              "id", "budgetId", "discountTypeId", "name", "target", "percentage", "students",
              "startYear", "startSemester", "endYear", "endSemester", "note", "originTemplateItemKey"
            ) VALUES (?, ?, 'discount-configurable', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            d1Id("discount"),
            budgetId,
            discount.name,
            discount.target,
            discount.percentage,
            discount.students,
            discount.startYear,
            discount.startSemester,
            discount.endYear,
            discount.endSemester,
            discount.note ?? null,
            discount.originTemplateItemKey ?? null,
          ),
        );
      }
    }

    if (externalIncome) {
      statements.push(database.prepare(`DELETE FROM "ExternalIncome" WHERE "budgetId" = ?`).bind(budgetId));
      for (const income of externalIncome) {
        statements.push(
          database.prepare(`
            INSERT INTO "ExternalIncome" (
              "id", "budgetId", "type", "description", "year", "semester", "students",
              "amountPerStudent", "source", "note", "originTemplateItemKey"
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            d1Id("income"),
            budgetId,
            income.type,
            income.description,
            income.year,
            income.semester,
            income.students,
            income.amountPerStudent,
            income.source,
            income.note ?? null,
            income.originTemplateItemKey ?? null,
          ),
        );
      }
    }

    if (items) {
      statements.push(database.prepare(`DELETE FROM "BudgetItem" WHERE "budgetId" = ?`).bind(budgetId));
      for (const item of items) {
        statements.push(
          database.prepare(`
            INSERT INTO "BudgetItem" (
              "id", "budgetId", "name", "description", "category", "year", "semester", "amount",
              "costType", "periodicity", "note", "originTemplateItemKey"
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            d1Id("budget-item"),
            budgetId,
            item.name,
            item.description,
            item.category,
            item.year,
            item.semester ?? null,
            item.amount,
            item.costType === "Compartido con otras cohortes" ? "COMPARTIDO" : "PROPIO_COHORTE",
            item.periodicity,
            item.note ?? null,
            item.originTemplateItemKey ?? null,
          ),
        );
      }
    }

    if (annualOverrides) {
      statements.push(database.prepare(`DELETE FROM "BudgetAnnualOverride" WHERE "budgetId" = ?`).bind(budgetId));
      for (const annual of annualOverrides) {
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
          d1Id("annual-override"), budgetId, annual.year, annual.directTeachingHourValue,
          annual.synchronousTeachingHourValue, annual.asynchronousTeachingHourValue, annual.maintenanceScholarshipMonthlyValue,
          annual.annualEnrollmentFee, annual.annualTuition, annual.thesisGuidancePerGraduatingStudent, annual.annualDirection,
          annual.directionProrated ? 1 : 0, annual.directionAllocationRate, annual.annualAssistance,
          annual.assistanceProrated ? 1 : 0, annual.assistanceAllocationRate,
          annual.annualOtherNonAcademicHonoraria, annual.otherNonAcademicProrated ? 1 : 0,
          annual.otherNonAcademicAllocationRate, annual.annualOperational, annual.annualSoftware, annual.annualDiffusion,
          annual.annualCongressesInternships, annual.annualBooksPublications, annual.annualTravelFreight, annual.annualPerDiem,
          annual.annualFoodBeverages, annual.annualOtherCosts, annual.centralOverheadRate, annual.facultyOverheadRate,
        ));
      }
    }


    if (sharedCourses) {
      statements.push(database.prepare(`DELETE FROM "SharedCourseEconomy" WHERE "budgetId" = ?`).bind(budgetId));
      for (const rule of sharedCourses) {
        statements.push(database.prepare(`
          INSERT INTO "SharedCourseEconomy" (
            "id", "budgetId", "courseName", "year", "semester", "teachingMode", "hours",
            "participantProgramIds", "allocationRate", "note", "createdAt", "updatedAt"
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `).bind(
          d1Id("shared-course"), budgetId, rule.courseName, rule.year, rule.semester, rule.teachingMode,
          rule.hours, d1Json(rule.participantProgramIds), rule.allocationRate, rule.note ?? null,
        ));
      }
    }

    const versionId = d1Id("budget-version");
    const snapshot = {
      budget: {
        ...json(current),
        ...header,
        facultyOverheadRate: isAcademic(effectiveProgram.type) ? 0 : (header.facultyOverheadRate ?? current.facultyOverheadRate),
        status: nextStatus,
      },
      semesters,
      discounts,
      externalIncome,
      items,
      annualOverrides,
      sharedCourses,
    };
    statements.push(
      database.prepare(`
        INSERT INTO "BudgetVersion" (
          "id", "budgetId", "number", "status", "snapshot", "changeNote", "createdAt"
        ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      `).bind(
        versionId,
        budgetId,
        nextVersion,
        nextStatus,
        d1Json(snapshot),
        changeNote || "Modificación del presupuesto",
      ),
      database.prepare(`
        INSERT INTO "AuditLog" (
          "id", "userId", "budgetId", "versionId", "entity", "entityId", "action",
          "previousValue", "newValue", "createdAt"
        ) VALUES (?, ?, ?, ?, 'CohortBudget', ?, 'UPDATE', ?, ?, CURRENT_TIMESTAMP)
      `).bind(
        d1Id("audit"),
        identity.userId,
        budgetId,
        versionId,
        budgetId,
        d1Json(current),
        d1Json(input),
      ),
    );

    await runD1Batch(statements);
    const record = await prisma.cohortBudget.findUnique({ where: { id: budgetId } });
    const version = await prisma.budgetVersion.findUnique({ where: { id: versionId } });
    if (!record || !version) throw new Error("NOT_FOUND");

    return Response.json(json({ ...record, version }));
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ budgetId: string }> }) {
  try {
    const identity = await requireApiIdentity(request);
    const { budgetId } = await context.params;
    const prisma = getPrismaClient();
    const current = await prisma.cohortBudget.findFirst({ where: { id: budgetId, deletedAt: null } });
    if (!current) throw new Error("NOT_FOUND");
    const allowed = current.status === "APROBADO"
      ? hasAccess(identity, "APROBADOR")
      : hasAccess(identity, "GESTOR") && current.workflowStage === "GESTION";
    if (!allowed) throw new Error("FORBIDDEN");

    const database = d1Database();
    await runD1Batch([
      database.prepare(`
        UPDATE "CohortBudget"
        SET "deletedAt" = CURRENT_TIMESTAMP, "deletedById" = ?, "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ?
      `).bind(identity.userId, budgetId),
      database.prepare(`
        INSERT INTO "AuditLog" (
          "id", "userId", "budgetId", "entity", "entityId", "action", "previousValue", "createdAt"
        ) VALUES (?, ?, ?, 'CohortBudget', ?, 'SOFT_DELETE', ?, CURRENT_TIMESTAMP)
      `).bind(d1Id("audit"), identity.userId, budgetId, budgetId, d1Json(current)),
    ]);
    return new Response(null, { status: 204 });
  } catch (error) {
    return apiError(error);
  }
}
