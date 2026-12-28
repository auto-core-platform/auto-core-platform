import type { WorkshopEstimate } from '@/api/workshop-estimates'
import { customerShare, type BillingBearer, type ShareLine } from './customer-share'
import { overApprovedAmount } from './estimate-over-approval'

/** What the work order waits for next. Language-free: the component maps the kind to a text and an action. */
export type NextStep =
  | { kind: 'CHECK_IN_OPEN' }
  | { kind: 'OPEN_DRAFTS'; drafts: NextStepInvoice[] }
  | { kind: 'AWAITING_APPROVAL'; since: Date | null; estimateVersion: number }
  | { kind: 'OVER_APPROVAL'; amount: number; estimateVersion: number | null }
  | { kind: 'PARTS_MISSING'; count: number }
  | { kind: 'CAR_WITH_CUSTOMER'; call: boolean }
  | { kind: 'READY_FOR_BILLING' }
  | { kind: 'FINISH_PENDING'; taskId: string }
  | { kind: 'WORK_RUNNING'; done: number; total: number }
  | { kind: 'NO_TASKS' }
  | { kind: 'WAITING_FOR_ARRIVAL' }
  | { kind: 'WAITING_TO_START' }

export interface NextStepTask {
  id?: string
  status: string
  customer_declined_at?: string | null
  cost_bearer?: BillingBearer | null
  lineItems?: ReadonlyArray<ShareLine & { type?: string | null; partExecutionStatus?: string | null }> | null
}

export interface NextStepInvoice {
  id: string
  status?: string
  cost_bearer?: BillingBearer
  invoice_number?: string | null
  draft_number?: string
  fully_credited_at?: string | null
}

export interface NextStepInput {
  order: {
    status: string
    tasks?: ReadonlyArray<NextStepTask> | null
    invoices?: ReadonlyArray<NextStepInvoice> | null
    car_with_customer_since?: unknown
    scheduled_start_at?: string | null
    scheduledStartAt?: string | null
  }
  estimate?: Pick<WorkshopEstimate, 'versions' | 'current_total_gross' | 'overrun_warning'> | null
  /** The vehicle check-in is not completed yet (only meaningful while the order is in Annahme or In Arbeit). */
  checkInOpen: boolean
}

const OPEN_PART_STATUSES = ['REQUESTED', 'PENDING_PICK']

function openPartCount(tasks: ReadonlyArray<NextStepTask>): number {
  return tasks
    .filter((task) => task.status !== 'DONE')
    .flatMap((task) => task.lineItems ?? [])
    .filter((line) => line.type === 'PART' && OPEN_PART_STATUSES.includes(line.partExecutionStatus ?? '')).length
}

function awaitingApproval(estimate: NextStepInput['estimate']): NextStep | null {
  const sent = [...(estimate?.versions ?? [])].reverse().find((version) => version.status === 'SENT')
  if (!sent) return null
  return { kind: 'AWAITING_APPROVAL', since: sent.sent_at ? new Date(sent.sent_at) : null, estimateVersion: sent.version }
}

function overApproval(estimate: NextStepInput['estimate']): NextStep | null {
  const amount = overApprovedAmount(estimate)
  if (amount === null) return null
  const versions = estimate?.versions ?? []
  return { kind: 'OVER_APPROVAL', amount, estimateVersion: versions.at(-1)?.version ?? null }
}

/**
 * AUT-3886: declining left only done work, but the order could not be completed without asking the office, e.g.
 * "Kunde informiert?". No task is left to tick, so the line offers the finish.
 */
function finishPending(status: string, tasks: ReadonlyArray<NextStepTask>, done: number): NextStep | null {
  if (status !== 'IN_PROGRESS' || done !== tasks.length || !tasks.some((task) => task.customer_declined_at)) return null
  const taskId = tasks.find((task) => !task.customer_declined_at)?.id
  return taskId ? { kind: 'FINISH_PENDING', taskId } : null
}

function tasksStep(status: string, tasks: ReadonlyArray<NextStepTask>): NextStep | null {
  const parts = openPartCount(tasks)
  if (parts > 0) return { kind: 'PARTS_MISSING', count: parts }
  const done = tasks.filter((task) => task.status === 'DONE').length
  const unfinished = finishPending(status, tasks, done)
  if (unfinished) return unfinished
  if (status === 'COMPLETED' || (tasks.length > 0 && done === tasks.length)) return { kind: 'READY_FOR_BILLING' }
  if (status === 'IN_PROGRESS') {
    return tasks.length === 0 ? { kind: 'NO_TASKS' } : { kind: 'WORK_RUNNING', done, total: tasks.length }
  }
  return status === 'SCHEDULED' ? { kind: 'WAITING_FOR_ARRIVAL' } : { kind: 'WAITING_TO_START' }
}

/** AUT-4621: the customer has the car; without a next visit and with every part there, call them. */
function carAway(order: NextStepInput['order']): NextStep | null {
  // Editing tasks can derive INTAKE again while the car is away.
  if (!order.car_with_customer_since || !['IN_PROGRESS', 'INTAKE'].includes(order.status)) return null
  const planned = order.scheduledStartAt ?? order.scheduled_start_at
  return { kind: 'CAR_WITH_CUSTOMER', call: !planned && openPartCount(order.tasks ?? []) === 0 }
}

/** Whether any billable line leaves the customer something to pay. */
function hasCustomerShare(tasks: ReadonlyArray<NextStepTask>): boolean {
  return tasks.some((task) =>
    (task.lineItems ?? []).some((line) => line.partExecutionStatus !== 'CANCELLED' && customerShare(task, line) > 0),
  )
}

/** The customer is billed (or pays nothing), but drafts for other cost bearers are still open (AUT-4047). */
function openDrafts(order: NextStepInput['order']): NextStep | null {
  // A fully credited invoice no longer bills anyone (AUT-4049).
  const invoices = (order.invoices ?? []).filter((invoice) => !invoice.fully_credited_at)
  const drafts = invoices.filter((invoice) => invoice.status === 'DRAFT')
  if (order.status !== 'COMPLETED' || drafts.length === 0) return null
  const ofCustomer = invoices.filter((invoice) => (invoice.cost_bearer ?? 'CUSTOMER') === 'CUSTOMER')
  if (ofCustomer.some((invoice) => invoice.status === 'DRAFT')) return null
  // Without the customer's invoice (e.g. its draft was discarded) billing comes first: the others cannot be issued.
  if (ofCustomer.length === 0 && hasCustomerShare(order.tasks ?? [])) return null
  return { kind: 'OPEN_DRAFTS', drafts }
}

/**
 * The one next step of an open work order, from status and data only (AUT-2720). First match wins:
 * 0. completed order with open drafts of other cost bearers after the customer's invoice,
 * 1. check-in open (Annahme / In Arbeit), 2. estimate sent and not approved, 3. order above the approval and the
 * customer not told that amount, 4. open part lines on tasks that are not done, 5. all tasks done (or Abgeschlossen):
 * ready for billing.
 * Otherwise a neutral line without action: "n von m Aufgaben erledigt" while work runs, "no tasks yet", or a waiting
 * line for Geplant/Annahme. Invoiced and cancelled orders have no next step (null), also unknown statuses.
 */
export function deriveNextStep({ order, estimate, checkInOpen }: NextStepInput): NextStep | null {
  const { status } = order
  if (!['SCHEDULED', 'INTAKE', 'IN_PROGRESS', 'COMPLETED'].includes(status)) return null
  if (checkInOpen && !order.car_with_customer_since && (status === 'INTAKE' || status === 'IN_PROGRESS')) return { kind: 'CHECK_IN_OPEN' }
  return (
    openDrafts(order) ?? awaitingApproval(estimate) ?? overApproval(estimate) ?? carAway(order) ?? tasksStep(status, order.tasks ?? [])
  )
}
