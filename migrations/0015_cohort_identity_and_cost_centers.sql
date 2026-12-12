-- Additive: no historical budget amount, status, or snapshot is rewritten.
ALTER TABLE "CohortBudget" ADD COLUMN "cohortId" TEXT;
ALTER TABLE "CohortBudget" ADD COLUMN "cohortRevision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "CohortBudget" ADD COLUMN "historicalCostCenters" TEXT NOT NULL DEFAULT '{}';
ALTER TABLE "CohortBudget" ADD COLUMN "legacyCohortIdentity" BOOLEAN NOT NULL DEFAULT false;
-- Existing rows are distinct unless a responsible person explicitly verifies a link.
UPDATE "CohortBudget" SET "cohortId" = 'legacy:' || "id", "legacyCohortIdentity" = true WHERE "cohortId" IS NULL;
CREATE UNIQUE INDEX "CohortBudget_cohortId_cohortRevision_key" ON "CohortBudget"("cohortId", "cohortRevision");
