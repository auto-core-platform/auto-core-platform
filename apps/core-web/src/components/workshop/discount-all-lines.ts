import type { CostBearer } from '@/api/types'
import { roundMoney } from '@/lib/money'
import { discountPatch, type DiscountMode, type LineDiscountPatch } from './line-discount'
import type { TaskLineItem } from './TaskLineItemEditor'

export type DiscountTask = { id: string; costBearer?: CostBearer | null; lines: TaskLineItem[] }

function customerPays(line: TaskLineItem, taskBearer: CostBearer | null | undefined): boolean {
  const bearer = line.costBearer ?? taskBearer ?? 'CUSTOMER'
  return bearer === 'CUSTOMER' || bearer === 'GOODWILL'
}

/** No deduction, core or deposit line and nothing cancelled. */
function isDiscountable(line: TaskLineItem): boolean {
  const kind = line.lineKind ?? 'STANDARD'
  return (
    (kind === 'STANDARD' || kind === 'PART_EXCHANGE') &&
    line.partExecutionStatus !== 'CANCELLED' &&
    !line.deductionReason &&
    line.unitPrice > 0
  )
}

function takesDiscount(line: TaskLineItem, taskBearer: CostBearer | null | undefined): boolean {
  return customerPays(line, taskBearer) && isDiscountable(line)
}

const cents = (line: TaskLineItem) => Math.round(roundMoney(line.qty * line.unitPrice) * 100)

/** Net before any discount of all lines that would get one: the most a EUR discount may be. */
export function discountableNet(tasks: DiscountTask[]): number {
  const total = tasks
    .flatMap((task) => task.lines.filter((line) => takesDiscount(line, task.costBearer)))
    .reduce((sum, line) => sum + cents(line), 0)
  return total / 100
}

/** The EUR amount split over the lines by their net; leftover cents go to the largest remainders. */
function splitAmount(amount: number, lines: TaskLineItem[]): Map<string, number> {
  const total = lines.reduce((sum, line) => sum + cents(line), 0)
  const wanted = Math.round(amount * 100)
  const shares = lines.map((line) => {
    const exact = (wanted * cents(line)) / total
    return { id: line.id, value: Math.floor(exact), rest: exact - Math.floor(exact) }
  })
  const left = wanted - shares.reduce((sum, share) => sum + share.value, 0)
  for (const share of [...shares].sort((a, b) => b.rest - a.rest).slice(0, left)) share.value += 1
  return new Map(shares.map((share) => [share.id, share.value / 100]))
}

function withPatch(line: TaskLineItem, patch: LineDiscountPatch): TaskLineItem {
  // A typed discount is the user's own, so the price group no longer prices the line.
  return { ...line, ...patch, ...(line.priceSource ? { priceSource: 'MANUAL' as const } : {}) }
}

/** The tasks that change, with their new lines: the discount replaces what the lines had. */
export function discountAllLines(tasks: DiscountTask[], mode: DiscountMode, value: number) {
  const eligible = tasks.flatMap((task) => task.lines.filter((line) => takesDiscount(line, task.costBearer)))
  const amounts = mode === 'FLAT_AMOUNT' && eligible.length > 0 ? splitAmount(value, eligible) : null
  const ids = new Set(eligible.map((line) => line.id))
  return tasks
    .filter((task) => task.lines.some((line) => ids.has(line.id)))
    .map((task) => ({
      taskId: task.id,
      items: task.lines.map((line) =>
        ids.has(line.id) ? withPatch(line, discountPatch(mode, amounts ? amounts.get(line.id)! : value)) : line,
      ),
    }))
}
