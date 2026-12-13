import { d1Database } from "@/lib/runtime-env";

export const requiredCohortColumns = ["cohortId","cohortRevision","historicalCostCenters","legacyCohortIdentity"] as const;

export function missingCohortColumns(columns: string[]) {
  const present = new Set(columns);
  return requiredCohortColumns.filter(column => !present.has(column));
}

/** Read-only compatibility check. Never applies a migration or modifies a record. */
export async function assertCohortSchema() {
  const info = await d1Database().prepare('PRAGMA table_info("CohortBudget")').all<{name:string}>();
  const missing = missingCohortColumns(info.results.map(column => column.name));
  if (missing.length) {
    console.error("[COHORT_SCHEMA_PENDING] DB binding: missing CohortBudget columns:", missing.join(", "));
    throw new Error("COHORT_SCHEMA_PENDING");
  }
}
