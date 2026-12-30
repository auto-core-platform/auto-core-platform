import { isDiscountAllowed, parseDiscount, type DiscountMode } from '@/components/workshop/line-discount'
import { formatCurrency } from '@/lib/utils'
import type { DiscountState, GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'
import type { CheckoutSummaryProps } from './CheckoutSummary'
import { takesDiscount } from './shared-task-discount'

/** AUT-4063: the upper limit to name under a discount field with an invalid entry; null while the entry is fine. */
export function discountLimit(mode: DiscountMode | null, text: string, lineAmount: number): string | null {
  const kind = mode ?? 'PERCENTAGE'
  const value = parseDiscount(text)
  if (value !== null && isDiscountAllowed(kind, value, lineAmount)) return null
  return kind === 'PERCENTAGE' ? '100 %' : formatCurrency(lineAmount)
}

type Line = GroupedCheckoutTask['lines'][number]

function isInvalidLine(line: Line): boolean {
  return takesDiscount(line) && discountLimit(line.discount.type, line.discount.value, line.baseAmount) !== null
}

function isInvalidTask({ lines }: GroupedCheckoutTask, text: string): boolean {
  return lines.some(takesDiscount) && discountLimit('PERCENTAGE', text, 0) !== null
}

/** True while a field of the open billing shows a discount error; an issued invoice has no fields to correct. */
export function hasInvalidDiscount(
  groups: GroupedCheckoutTask[],
  taskOverrides: Record<string, string>,
  isLocked: boolean,
  /** AUT-4064: "Rabatt gesamt" or the final price shows an error. */
  invalidInvoiceDiscount = false,
): boolean {
  if (isLocked) return false
  if (invalidInvoiceDiscount) return true
  return groups.some((group) => isInvalidTask(group, taskOverrides[group.task.id] ?? '') || group.lines.some(isInvalidLine))
}

/** The entries that may be stored; an invalid one stays in its field and is never sent. */
export function validDiscounts(
  overrides: Record<string, DiscountState>,
  groups: GroupedCheckoutTask[],
): Record<string, DiscountState> {
  const invalid = new Set(groups.flatMap((group) => group.lines.filter(isInvalidLine).map((line) => line.rowKey)))
  return Object.fromEntries(Object.entries(overrides).filter(([rowKey]) => !invalid.has(rowKey)))
}

/** True while an entry was left out of `validDiscounts`. */
export function hasInvalidEntry(overrides: Record<string, DiscountState>, groups: GroupedCheckoutTask[]): boolean {
  return Object.keys(validDiscounts(overrides, groups)).length < Object.keys(overrides).length
}

/** An invalid discount blocks creating and issuing, and names itself under the disabled button. */
export function gateInvalidDiscount(
  invalid: boolean,
  gate: { canCreate: boolean; canIssue: boolean; issueBlocked: CheckoutSummaryProps['issueBlocked'] },
): typeof gate {
  return invalid ? { canCreate: false, canIssue: false, issueBlocked: 'invalidDiscount' } : gate
}
