export type BillingBearer = 'CUSTOMER' | 'WARRANTY' | 'GOODWILL' | 'INTERNAL'

export type ShareLine = { costBearer?: BillingBearer | null; customerSharePct?: number | null }

/** The part of a line the customer pays, 0 to 1. The line's own bearer wins over the task's. */
export function customerShare(task: { cost_bearer?: BillingBearer | null }, line: ShareLine): number {
  const bearer = line.costBearer ?? task.cost_bearer ?? 'CUSTOMER'
  if (bearer === 'GOODWILL') return (line.customerSharePct ?? 0) / 100
  return bearer === 'CUSTOMER' ? 1 : 0
}
