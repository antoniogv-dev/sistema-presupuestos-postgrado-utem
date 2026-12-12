import type { BreakEvenResult } from "./break-even";
import type { BudgetResult } from "./types";

/** Complete-program tuition equivalents, net of benefits but before bad debt.
 * Keep the approved break-even engine unchanged; convert its reference-year units
 * to full-program units using the same projected mix and horizon. */
export function cohortIncomeMetrics(result: BudgetResult, initialStudents: number, breakEven: BreakEvenResult | null) {
  const tuition = result.pricing.programTotalTuition;
  const afterBenefits = result.annualFlows.reduce((sum, flow) => sum + flow.tuitionAfterBenefits, 0);
  const equivalent = tuition > 0 ? afterBenefits / tuition : null;
  const operationalIncome = result.annualFlows.reduce((sum, flow) => sum + flow.netTuitionIncome + flow.recognizedEnrollmentFee, 0);
  const otherIncome = result.annualFlows.reduce((sum, flow) => sum + flow.externalIncome + flow.institutionalFinancing + flow.otherIncome, 0);
  const income = operationalIncome + otherIncome;
  const exact = breakEven?.minimumEquivalentEnrollmentsExact;
  const reference = breakEven?.currentEquivalentEnrollments ?? 0;
  const scale = exact != null && reference > 0 && equivalent != null && equivalent > 0 ? exact / reference : null;
  const minimumEquivalent = scale != null && equivalent != null ? equivalent * scale : null;
  const minimumStudentsAtMix = scale != null && initialStudents > 0 ? Math.ceil(Math.max(0, initialStudents * scale) - 1e-9) : null;
  const minimumTuitionAfterBenefits = scale != null ? afterBenefits * scale : null;
  const minimumBudgetIncome = scale != null ? operationalIncome * scale + otherIncome : null;
  const gap = minimumEquivalent != null && equivalent != null ? equivalent - minimumEquivalent : null;
  return { equivalent, afterBenefits, income, minimumEquivalent, minimumStudentsAtMix, minimumTuitionAfterBenefits, minimumBudgetIncome, gap };
}
