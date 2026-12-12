/** Import identity is independent from academic plan label and budget revision. */
export function hasExistingImportCohort(
  records: readonly { programId: string; startYear: number; startSemester: number; status: string; deletedAt?: unknown }[],
  candidate: { programId: string; startYear: number; startSemester: number },
): boolean {
  return records.some(row => !row.deletedAt && !["REEMPLAZADO", "Reemplazado"].includes(row.status)
    && row.programId === candidate.programId && row.startYear === candidate.startYear && row.startSemester === candidate.startSemester);
}
