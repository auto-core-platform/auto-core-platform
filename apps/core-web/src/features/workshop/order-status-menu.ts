/** Why an entry of the status menu cannot run right now. Language-free: the component maps it to a text. */
export type OrderMenuBlock = 'WORK_STARTED' | 'INVOICED' | 'STOCK_PREP'

export interface OrderMenuTask {
  status: string
}

export interface OrderMenuInput {
  status: string
  purpose?: string | null
  tasks?: ReadonlyArray<OrderMenuTask> | null
}

const CANCELLABLE_STATUSES = ['SCHEDULED', 'INTAKE']

/** Early guard for the common backend cancel rules (before work starts, no stock prep). Labor, invoice and loaner checks stay with the server's 409. */
export function cancelBlock({ status, purpose, tasks }: OrderMenuInput): OrderMenuBlock | null {
  if (status === 'INVOICED') return 'INVOICED'
  if (!CANCELLABLE_STATUSES.includes(status)) return 'WORK_STARTED'
  if (purpose === 'STOCK_PREP') return 'STOCK_PREP'
  if ((tasks ?? []).some((task) => task.status !== 'NOT_STARTED')) return 'WORK_STARTED'
  return null
}

/** A cancelled order has no further step: its badge stays a plain label. */
export function hasStatusMenu(status: string): boolean {
  return status !== 'CANCELLED'
}
