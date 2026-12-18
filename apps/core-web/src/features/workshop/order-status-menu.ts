import { OPEN_PART_STATUSES } from './next-step'

/** Why an entry of the status menu cannot run right now. Language-free: the component maps it to a text. */
export type OrderMenuBlock = 'WORK_STARTED' | 'INVOICED' | 'STOCK_PREP' | 'TASKS_OPEN' | 'NO_TASKS' | 'PARTS_OPEN'

export interface OrderMenuTask {
  status: string
  lineItems?: ReadonlyArray<{ type?: string | null; partExecutionStatus?: string | null }> | null
}

export interface OrderMenuInput {
  status: string
  purpose?: string | null
  tasks?: ReadonlyArray<OrderMenuTask> | null
}

const CANCELLABLE_STATUSES = ['SCHEDULED', 'INTAKE']

/** Mirrors the backend cancel rules (`executeCancelWorkshopOrder`): before work starts, never stock preparation. */
export function cancelBlock({ status, purpose, tasks }: OrderMenuInput): OrderMenuBlock | null {
  if (status === 'INVOICED') return 'INVOICED'
  if (!CANCELLABLE_STATUSES.includes(status)) return 'WORK_STARTED'
  if (purpose === 'STOCK_PREP') return 'STOCK_PREP'
  if ((tasks ?? []).some((task) => task.status !== 'NOT_STARTED')) return 'WORK_STARTED'
  return null
}

/** Billing needs all tasks done and no open part lines; the footer then offers the checkout. */
export function billingBlock({ status, tasks }: OrderMenuInput): OrderMenuBlock | null {
  const list = tasks ?? []
  if (status === 'COMPLETED') return null
  if (list.length === 0) return 'NO_TASKS'
  const open = list.filter((task) => task.status !== 'DONE')
  const partsOpen = open.some((task) =>
    (task.lineItems ?? []).some((line) => line.type === 'PART' && OPEN_PART_STATUSES.includes(line.partExecutionStatus ?? '')),
  )
  if (partsOpen) return 'PARTS_OPEN'
  return open.length > 0 ? 'TASKS_OPEN' : null
}

/** Billing is offered while the order is not yet invoiced or cancelled. */
export function offersBilling(status: string): boolean {
  return ['SCHEDULED', 'INTAKE', 'IN_PROGRESS', 'COMPLETED'].includes(status)
}

/** A cancelled order has no further step: its badge stays a plain label. */
export function hasStatusMenu(status: string): boolean {
  return status !== 'CANCELLED'
}
