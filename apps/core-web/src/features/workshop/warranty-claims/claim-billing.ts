import type { CostBearer, WarrantyClaim, WarrantyClaimType, WorkshopOrder, WorkshopTask } from '@/api/types'
import { taskLineNet } from '@/components/workshop/task-line-item-edits'
import { roundCents } from '@/lib/money'

/** AUT-4204: how a claim's decision and the cost bearer of the claimed lines fit together. */
export type ClaimBillingKind = 'open' | 'approved' | 'rejected'

export type ClaimBillingIssue = {
  key: string
  claimId: string
  taskTitle: string
  kind: ClaimBillingKind
  /** Who the invoice would go to as things stand. */
  payer: CostBearer
  amountCents: number
}

/** A task with claimed lines, as the payer prompt shows it. */
export type ClaimedTask = {
  taskId: string
  title: string
  claimedCents: number
  /** Net of the task's lines that are not on the claim; they move with the task. */
  otherCents: number
  /** Bearer of each claimed line, and whether the line carries its own one (the task select cannot change it). */
  lines: { payer: CostBearer; hasOwnBearer: boolean; billed: boolean }[]
}

/** What of the order says which lines and payers can still be billed. */
export type OrderBilling = Pick<WorkshopOrder, 'invoices' | 'billing_round' | 'billedLineItemIds'>

/** The bearer the claim type stands for when the manufacturer (or the shop) pays. */
const CLAIM_BEARER: Record<WarrantyClaimType, CostBearer> = {
  GARANTIE: 'WARRANTY',
  KULANZ: 'GOODWILL',
  GEWAEHRLEISTUNG: 'WARRANTY',
}

const APPROVED_BEARERS: Record<WarrantyClaimType, CostBearer[]> = {
  GARANTIE: ['WARRANTY'],
  KULANZ: ['GOODWILL'],
  GEWAEHRLEISTUNG: ['WARRANTY', 'INTERNAL'],
}

const REJECTED_OPTIONS: Record<WarrantyClaimType, CostBearer[]> = {
  GARANTIE: ['CUSTOMER', 'GOODWILL', 'INTERNAL'],
  KULANZ: ['CUSTOMER', 'INTERNAL'],
  GEWAEHRLEISTUNG: ['CUSTOMER', 'GOODWILL', 'INTERNAL'],
}

type DecidableClaim = Pick<WarrantyClaim, 'status' | 'decisionOutcome'>

/** The manufacturer's decision. A closed claim keeps it; a claim closed without one has none. */
export function claimOutcome(claim: DecidableClaim): 'APPROVED' | 'REJECTED' | null {
  if (claim.status === 'APPROVED' || claim.status === 'REJECTED') return claim.status
  return claim.decisionOutcome ?? null
}

export type DifferenceBearer = NonNullable<WarrantyClaim['differenceBearer']>

/** AUT-4229: who can bear the difference: the payers offered after a rejection of this claim type. */
export function differenceBearerOptions(type: WarrantyClaimType): DifferenceBearer[] {
  return REJECTED_OPTIONS[type] as DifferenceBearer[]
}

/** AUT-4229: an approval, open or closed, that promises less than was claimed; null otherwise. */
export function partialApproval(
  claim: DecidableClaim & Pick<WarrantyClaim, 'claimedAmountNet' | 'approvedAmountNet' | 'differenceBearer'>,
) {
  const { claimedAmountNet: claimed, approvedAmountNet: approved } = claim
  if (claimOutcome(claim) !== 'APPROVED' || claimed == null || approved == null) return null
  const claimedCents = roundCents(Number(claimed))
  const approvedCents = roundCents(Number(approved))
  if (approvedCents >= claimedCents) return null
  return {
    claimedCents,
    approvedCents,
    differenceCents: claimedCents - approvedCents,
    bearer: claim.differenceBearer ?? null,
  }
}

/** The status key of the claim's badge: a partial approval reads as such while the claim is approved. */
export function claimStatusKey(claim: Parameters<typeof partialApproval>[0]): string {
  return claim.status === 'APPROVED' && partialApproval(claim) ? 'PARTIALLY_APPROVED' : claim.status
}

/**
 * Whether the claimed lines' payers fit a partial approval: the bearer of the difference may take lines as long
 * as the claim's own payer still takes some.
 */
export function isSplitWithBearer(
  type: WarrantyClaimType,
  bearer: CostBearer | null,
  payers: readonly CostBearer[],
): boolean {
  const own = APPROVED_BEARERS[type]
  return (
    bearer !== null &&
    payers.some((payer) => own.includes(payer)) &&
    payers.every((payer) => payer === bearer || own.includes(payer))
  )
}

/** Partial claims that still decide about a line an invoice has not taken. */
export function findPartialClaims(input: Parameters<typeof findClaimBillingIssues>[0]): WarrantyClaim[] {
  const billed = new Set(input.order.billedLineItemIds)
  const invoiced = invoicedBearers(input.order)
  const open = new Set(
    input.tasks.flatMap((task) =>
      billableLines(task)
        .filter((line) => !billed.has(line.id) && !invoiced.has(billedPayer(task, line, input.splitEnabled)))
        .map((line) => line.id),
    ),
  )
  const deciding = [...claimsByLine(input.claims)].filter(([lineId]) => open.has(lineId))
  return [...new Set(deciding.map(([, match]) => match.claim))].filter((claim) => partialApproval(claim))
}

function claimKind(claim: DecidableClaim): ClaimBillingKind | null {
  if (claim.status === 'DRAFT' || claim.status === 'SUBMITTED_EXTERNALLY') return 'open'
  const outcome = claimOutcome(claim)
  if (outcome === null) return null
  return outcome === 'APPROVED' ? 'approved' : 'rejected'
}

/** The bearers offered after a decision: the claim's own on approval, the alternatives on rejection. */
export function payerOptions(type: WarrantyClaimType, outcome: 'APPROVED' | 'REJECTED'): CostBearer[] {
  return outcome === 'APPROVED' ? APPROVED_BEARERS[type] : REJECTED_OPTIONS[type]
}

function contradicts(kind: ClaimBillingKind, type: WarrantyClaimType, payer: CostBearer): boolean {
  if (kind === 'open') return true
  if (kind === 'approved') return !APPROVED_BEARERS[type].includes(payer)
  return payer === CLAIM_BEARER[type]
}

/** Without split invoicing every line goes to the customer, whatever bearer it carries. */
function billedPayer(
  task: WorkshopTask,
  line: NonNullable<WorkshopTask['lineItems']>[number],
  splitEnabled: boolean,
): CostBearer {
  if (!splitEnabled) return 'CUSTOMER'
  return line.costBearer ?? task.cost_bearer ?? 'CUSTOMER'
}

function billableLines(task: WorkshopTask) {
  return (task.lineItems ?? []).filter((line) => line.partExecutionStatus !== 'CANCELLED')
}

/**
 * Bearers whose invoice of the current billing round has left the draft state: they take no more lines. Invoices
 * of an earlier round or credited in full do not count (AUT-4049); what they billed is in billedLineItemIds.
 */
function invoicedBearers(order: OrderBilling): ReadonlySet<CostBearer> {
  return new Set(
    (order.invoices ?? [])
      .filter(
        (invoice) =>
          invoice.status !== 'DRAFT' &&
          !invoice.fully_credited_at &&
          (invoice.billing_round ?? 0) === (order.billing_round ?? 0),
      )
      .map((invoice) => invoice.cost_bearer ?? 'CUSTOMER'),
  )
}

/** The claimed lines that an earlier round has not billed yet: only they can still change their payer. */
function openLines(tasks: readonly ClaimedTask[]) {
  return tasks.flatMap((task) => task.lines.filter((line) => !line.billed))
}

/** The newest claim that still says something about a line decides about it. */
function claimsByLine(claims: readonly WarrantyClaim[]) {
  const byLine = new Map<string, { claim: WarrantyClaim; kind: ClaimBillingKind }>()
  const oldestFirst = [...claims].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  for (const claim of oldestFirst) {
    const kind = claimKind(claim)
    if (!kind) continue
    for (const line of claim.lines) byLine.set(line.workshopTaskLineItemId, { claim, kind })
  }
  return byLine
}

/** Not yet billed lines whose invoice would not match their claim, summed per task and reason. */
export function findClaimBillingIssues(input: {
  tasks: readonly WorkshopTask[]
  claims: readonly WarrantyClaim[]
  splitEnabled: boolean
  order: OrderBilling
}): ClaimBillingIssue[] {
  const byLine = claimsByLine(input.claims)
  const invoiced = invoicedBearers(input.order)
  const billed = new Set(input.order.billedLineItemIds)
  const issues = new Map<string, ClaimBillingIssue>()
  // AUT-4229: a partial claim whose lines are split between its own payer and the bearer is as agreed.
  const agreed = new Set(
    input.claims.filter((claim) => {
      const lines = claimedTasks(claim, input.tasks, input.splitEnabled, input.order.billedLineItemIds)
      const payers = lines.flatMap((task) => task.lines.map((line) => line.payer))
      return isSplitWithBearer(claim.type, partialApproval(claim)?.bearer ?? null, payers)
    }),
  )
  for (const task of input.tasks) {
    for (const line of billableLines(task)) {
      const match = byLine.get(line.id)
      if (!match || billed.has(line.id)) continue
      const payer = billedPayer(task, line, input.splitEnabled)
      if (invoiced.has(payer) || agreed.has(match.claim) || !contradicts(match.kind, match.claim.type, payer)) continue
      const key = `${task.id}:${match.claim.id}:${payer}`
      const issue = issues.get(key) ?? {
        key,
        claimId: match.claim.id,
        taskTitle: task.title,
        kind: match.kind,
        payer,
        amountCents: 0,
      }
      issue.amountCents += roundCents(taskLineNet(line))
      issues.set(key, issue)
    }
  }
  return [...issues.values()]
}

/** The tasks holding lines of one claim. */
export function claimedTasks(
  claim: Pick<WarrantyClaim, 'lines'>,
  tasks: readonly WorkshopTask[],
  splitEnabled: boolean,
  billedLineItemIds?: readonly string[],
): ClaimedTask[] {
  const claimed = new Set(claim.lines.map((line) => line.workshopTaskLineItemId))
  const billed = new Set(billedLineItemIds)
  return tasks.flatMap((task) => {
    const lines = billableLines(task)
    const onClaim = lines.filter((line) => claimed.has(line.id))
    if (onClaim.length === 0) return []
    const sum = (items: typeof lines) =>
      items.reduce((total, line) => total + roundCents(taskLineNet(line)), 0)
    return [
      {
        taskId: task.id,
        title: task.title,
        claimedCents: sum(onClaim),
        otherCents: sum(lines.filter((line) => !claimed.has(line.id) && !billed.has(line.id))),
        lines: onClaim.map((line) => ({
          payer: billedPayer(task, line, splitEnabled),
          hasOwnBearer: line.costBearer != null,
          billed: billed.has(line.id),
        })),
      },
    ]
  })
}

/** Tasks whose cost bearer has to be set so that their claimed lines go to `payer`. */
export function tasksToSwitch(tasks: readonly ClaimedTask[], payer: CostBearer): ClaimedTask[] {
  return tasks.filter((task) => openLines([task]).some((line) => !line.hasOwnBearer && line.payer !== payer))
}

/** True when every claimed line that is still open goes to `payer` as things stand. */
export function isPaidBy(tasks: readonly ClaimedTask[], payer: CostBearer): boolean {
  return openLines(tasks).every((line) => line.payer === payer)
}

/**
 * Why the claimed lines cannot all be moved to `payer`, or null. An issued invoice of that payer takes no more
 * lines, so they would never be billed. A line with its own bearer does not follow its task.
 */
export function payerBlock(
  order: OrderBilling,
  tasks: readonly ClaimedTask[],
  payer: CostBearer,
): 'invoiced' | 'ownBearer' | null {
  if (isPaidBy(tasks, payer)) return null
  if (invoicedBearers(order).has(payer)) return 'invoiced'
  const stuck = openLines(tasks).some((line) => line.hasOwnBearer && line.payer !== payer)
  return stuck ? 'ownBearer' : null
}

/** Nothing is left to change: an earlier round billed every claimed line, or an open one is on an issued invoice. */
export function isAlreadyBilled(order: OrderBilling, tasks: readonly ClaimedTask[]): boolean {
  const open = openLines(tasks)
  const invoiced = invoicedBearers(order)
  return (tasks.length > 0 && open.length === 0) || open.some((line) => invoiced.has(line.payer))
}
