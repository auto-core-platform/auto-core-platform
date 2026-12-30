/** Why an entry of the status menu cannot run right now. Language-free: the component maps it to a text. */
export type OrderMenuBlock = 'WORK_STARTED' | 'WORK_STARTED_ABORT' | 'INVOICED' | 'STOCK_PREP'

export interface OrderMenuTask {
  status: string
}

export interface OrderMenuInput {
  status: string
  purpose?: string | null
  tasks?: ReadonlyArray<OrderMenuTask> | null
}

const CANCELLABLE_STATUSES = ['SCHEDULED', 'INTAKE']

function hasStartedTask(tasks: OrderMenuInput['tasks']): boolean {
  return (tasks ?? []).some((task) => task.status !== 'NOT_STARTED')
}

/** AUT-3202: started work is stopped instead of cancelled. The server checks parts, invoice and loaner. */
export function isAbortOffered({ status, purpose, tasks }: OrderMenuInput): boolean {
  if (purpose === 'STOCK_PREP') return false
  if (status === 'IN_PROGRESS') return true
  return CANCELLABLE_STATUSES.includes(status) && hasStartedTask(tasks)
}

/** Early guard for the common backend cancel rules (before work starts, no stock prep). Labor, invoice and loaner checks stay with the server's 409. */
export function cancelBlock(input: OrderMenuInput): OrderMenuBlock | null {
  const { status, purpose, tasks } = input
  if (isAbortOffered(input)) return 'WORK_STARTED_ABORT'
  if (status === 'INVOICED') return 'INVOICED'
  if (!CANCELLABLE_STATUSES.includes(status)) return 'WORK_STARTED'
  if (purpose === 'STOCK_PREP') return 'STOCK_PREP'
  if (hasStartedTask(tasks)) return 'WORK_STARTED'
  return null
}

/** A cancelled order only opens a menu while its cancellation can be taken back (AUT-4028). */
export function hasStatusMenu(status: string, reopenOffered = false): boolean {
  return status !== 'CANCELLED' || reopenOffered
}
