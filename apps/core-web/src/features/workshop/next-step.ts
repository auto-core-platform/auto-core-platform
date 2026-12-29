import type { WorkshopEstimate } from '@/api/workshop-estimates'
import { customerShare, type BillingBearer, type ShareLine } from './customer-share'
import { overApprovedAmount } from './estimate-over-approval'

/** What the work order waits for next. Language-free: the component maps the kind to a text and an action. */
export type NextStep =
  | { kind: 'CHECK_IN_OPEN' }
  | { kind: 'OPEN_FINDING'; count: number }
  | { kind: 'OPEN_DRAFTS'; drafts: NextStepInvoice[] }
  | { kind: 'AWAITING_APPROVAL'; since: Date | null; estimateVersion: number }
  | { kind: 'OVER_APPROVAL'; amount: number; estimateVersion: number | null }
  | { kind: 'WAITING_CUSTOMER'; since: Date | null }
  | { kind: 'PARTS_MISSING'; count: number }
  | { kind: 'PARTS_TO_PICK'; count: number }
  | { kind: 'PARTS_OPEN'; count: number }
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
  status_changed_at?: string | null
  cost_bearer?: BillingBearer | null
  lineItems?: ReadonlyArray<ShareLine & { id?: string; type?: string | null; partExecutionStatus?: string | null }> | null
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
  estimate?: Pick<WorkshopEstimate, 'versions' | 'current_total_gross' | 'overrun_warning' | 'deviates'> | null
  /** The vehicle check-in is not completed yet (only meaningful while the order is in Annahme or In Arbeit). */
  checkInOpen: boolean
  /** Mechanic findings of the order that nobody has answered. */
  openFindings?: number
  /** Open part lines the site cannot cover, from the order's supply data; null while that is unknown. */
  missingPartLineIds?: ReadonlySet<string> | null
}

const OPEN_PART_STATUSES = ['REQUESTED', 'PENDING_PICK']

function openPartLines(tasks: ReadonlyArray<NextStepTask>) {
  return tasks
    .filter((task) => task.status !== 'DONE')
    .flatMap((task) => task.lineItems ?? [])
    .filter((line) => line.type === 'PART' && OPEN_PART_STATUSES.includes(line.partExecutionStatus ?? ''))
}

/** Missing parts first, then parts that only need picking; without supply data only "open" (AUT-4742). */
function partsStep(tasks: ReadonlyArray<NextStepTask>, missingIds: NextStepInput['missingPartLineIds']): NextStep | null {
  const open = openPartLines(tasks)
  if (open.length === 0) return null
  if (!missingIds) return { kind: 'PARTS_OPEN', count: open.length }
  const missing = open.filter((line) => line.id && missingIds.has(line.id)).length
  return missing > 0 ? { kind: 'PARTS_MISSING', count: missing } : { kind: 'PARTS_TO_PICK', count: open.length }
}

/** Since when the longest waiting task waits for the customer. */
function waitingCustomer(tasks: ReadonlyArray<NextStepTask>): NextStep | null {
  const waiting = tasks.filter((task) => task.status === 'WAITING_CUSTOMER')
  if (waiting.length === 0) return null
  const since = waiting.flatMap((task) => (task.status_changed_at ? [task.status_changed_at] : [])).sort()[0]
  return { kind: 'WAITING_CUSTOMER', since: since ? new Date(since) : null }
}

function awaitingApproval(estimate: NextStepInput['estimate']): NextStep | null {
  const sent = [...(estimate?.versions ?? [])].reverse().find((version) => version.status === 'SENT')
  if (!sent) return null
  return { kind: 'AWAITING_APPROVAL', since: sent.sent_at ? new Date(sent.sent_at) : null, estimateVersion: sent.version }
}

function overApproval(estimate: NextStepInput['estimate']): NextStep | null {
  // Only above the threshold somebody must ask the customer (ADR-0025); below it the footer names the amount.
  const amount = estimate?.deviates === true ? overApprovedAmount(estimate) : null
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

function progressStep(status: string, tasks: ReadonlyArray<NextStepTask>): NextStep {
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
function carAway(order: NextStepInput['order'], missingIds: NextStepInput['missingPartLineIds']): NextStep | null {
  // Editing tasks can derive INTAKE again while the car is away.
  if (!order.car_with_customer_since || !['IN_PROGRESS', 'INTAKE'].includes(order.status)) return null
  const planned = order.scheduledStartAt ?? order.scheduled_start_at
  const parts = partsStep(order.tasks ?? [], missingIds)
  return { kind: 'CAR_WITH_CUSTOMER', call: !planned && (parts === null || parts.kind === 'PARTS_TO_PICK') }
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
 * 1. check-in open (Annahme / In Arbeit), 2. a mechanic finding without an answer, 3. estimate sent and not approved,
 * 4. order above the approval and the customer not told that amount, 5. the car is with the customer, 6. a task waits
 * for the customer, 7. parts missing, 8. parts to pick, 9. all tasks done (or Abgeschlossen): ready for billing.
 * Otherwise a neutral line without action: "n von m Aufgaben erledigt" while work runs, "no tasks yet", or a waiting
 * line for Geplant/Annahme. Invoiced and cancelled orders have no next step (null), also unknown statuses.
 */
export function deriveNextStep({ order, estimate, checkInOpen, openFindings = 0, missingPartLineIds = null }: NextStepInput): NextStep | null {
  const { status } = order
  if (!['SCHEDULED', 'INTAKE', 'IN_PROGRESS', 'COMPLETED'].includes(status)) return null
  if (checkInOpen && !order.car_with_customer_since && (status === 'INTAKE' || status === 'IN_PROGRESS')) return { kind: 'CHECK_IN_OPEN' }
  const tasks = order.tasks ?? []
  return (
    openDrafts(order) ??
    (openFindings > 0 ? { kind: 'OPEN_FINDING', count: openFindings } : null) ??
    awaitingApproval(estimate) ??
    overApproval(estimate) ??
    carAway(order, missingPartLineIds) ??
    waitingCustomer(tasks) ??
    partsStep(tasks, missingPartLineIds) ??
    progressStep(status, tasks)
  )
}
