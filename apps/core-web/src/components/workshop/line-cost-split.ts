import type { CostBearer } from '@/api/types'
import { roundMoney } from '@/lib/money'
import { validateLineNumber } from './line-number-input'
import { taskLineNet } from './task-line-item-edits'

/** What the user can change about who pays one line. `bearerEdited` makes the next save send it. */
export interface LineBearerPatch {
  costBearer: CostBearer | null
  customerSharePct: number | null
  bearerEdited: true
}

/** A line without its own cost bearer (null) follows the task. */
export function lineBearerPatch(bearer: CostBearer, taskBearer: CostBearer, sharePct: number | null): LineBearerPatch {
  const share = bearer === 'GOODWILL' && sharePct ? sharePct : null
  // The server keeps a share only on a line that names GOODWILL itself.
  const costBearer = bearer === taskBearer && share === null ? null : bearer
  return { costBearer, customerSharePct: share, bearerEdited: true }
}

/** A share of a warranty line is billed as goodwill, as after an approval (AUT-4582). */
export function customerSharePatch(bearer: CostBearer, taskBearer: CostBearer, sharePct: number | null): LineBearerPatch {
  return lineBearerPatch(sharePct ? 'GOODWILL' : bearer, taskBearer, sharePct)
}

export function takesCustomerShare(bearer: CostBearer): boolean {
  return bearer === 'WARRANTY' || bearer === 'GOODWILL'
}

/** The typed percentage; null for an empty field, undefined when it is no number from 0 to 100. */
export function parseSharePct(text: string): number | null | undefined {
  if (!text.trim()) return null
  const result = validateLineNumber('price', text)
  if (!result.ok || result.value === null || result.value > 100) return undefined
  return result.value
}

/** Net of the line per payer at its own price, rounded like the invoice split. */
export function splitLineNet(line: Parameters<typeof taskLineNet>[0], sharePct: number): { customer: number; other: number } {
  const net = roundMoney(taskLineNet(line))
  const customer = roundMoney((net * sharePct) / 100)
  return { customer, other: roundMoney(net - customer) }
}
