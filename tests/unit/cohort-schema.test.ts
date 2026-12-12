import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/runtime-env",()=>({d1Database:vi.fn()}));
import { d1Database } from "@/lib/runtime-env";
import { assertCohortSchema, missingCohortColumns, requiredCohortColumns } from "@/lib/database/cohort-schema";
describe("compatibilidad de esquema de cohortes",()=>{
  it("detecta el esquema anterior sin confundirlo con una base vacía",()=>{
    expect(missingCohortColumns(["id","programId"])).toEqual([...requiredCohortColumns]);
  });
  it("acepta el esquema completo",()=>expect(missingCohortColumns([...requiredCohortColumns])).toEqual([]));
  it("diagnostica columnas ausentes mediante una consulta de sólo lectura",async()=>{
    const prepare=vi.fn(()=>({all:async()=>({results:[{name:"id"}]})}));
    vi.mocked(d1Database).mockReturnValue({prepare} as unknown as ReturnType<typeof d1Database>);
    await expect(assertCohortSchema()).rejects.toThrow("COHORT_SCHEMA_PENDING");
    expect(prepare).toHaveBeenCalledWith('PRAGMA table_info("CohortBudget")');
  });
});
