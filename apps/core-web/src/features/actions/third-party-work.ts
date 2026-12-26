import type { CostBearer } from '@/api/types'

type Task = { cost_bearer?: CostBearer | null; lineItems?: ReadonlyArray<object> }

const paidByThirdParty = (bearer: CostBearer | null | undefined) => bearer === 'WARRANTY' || bearer === 'GOODWILL'

/** AUT-4587: the task or one of its lines is warranty or goodwill work, so it has a payer to show. */
export function hasThirdPartyWork(task: Task): boolean {
  return (
    paidByThirdParty(task.cost_bearer) ||
    (task.lineItems ?? []).some((line) => paidByThirdParty((line as { costBearer?: CostBearer | null }).costBearer))
  )
}
