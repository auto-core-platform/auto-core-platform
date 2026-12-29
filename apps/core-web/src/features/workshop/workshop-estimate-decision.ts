import type { WorkshopEstimateStatus, WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { validateLineNumber } from '@/components/workshop/line-number-input'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { i18n } from '@/lib/i18n'

function workshopT(key: string, options?: Record<string, unknown>): string {
  return String(i18n.t(key as never, { ns: 'workshop', ...options }))
}

type EstimateApprovalSummary = NonNullable<WorkshopEstimateVersionSummary['approval']>

/**
 * Copy and input rules for advisor-recorded estimate decisions and overrun notices (AUT-355). The backend stays
 * authoritative for every rule; these helpers only shape what the advisor sees and what the form sends.
 */

export type AdvisorChannel = 'PHONE' | 'IN_PERSON' | 'EMAIL'
export type CustomerReaction = 'AGREED' | 'DECLINED' | 'QUESTIONED' | 'CALLBACK_REQUESTED' | 'NO_RESPONSE'
export type EstimateDecision = 'APPROVED' | 'DECLINED'

const ADVISOR_CHANNELS: AdvisorChannel[] = ['PHONE', 'IN_PERSON', 'EMAIL']
const CUSTOMER_REACTIONS: CustomerReaction[] = [
  'AGREED',
  'DECLINED',
  'QUESTIONED',
  'CALLBACK_REQUESTED',
  'NO_RESPONSE',
]

export function advisorChannelOptions(): ReadonlyArray<{ value: AdvisorChannel; label: string }> {
  return ADVISOR_CHANNELS.map((value) => ({
    value,
    label: i18n.t(`estimateDecision.advisorChannel.${value}`, { ns: 'workshop' }),
  }))
}

export function customerReactionOptions(): ReadonlyArray<{ value: CustomerReaction; label: string }> {
  return CUSTOMER_REACTIONS.map((value) => ({
    value,
    label: i18n.t(`estimateDecision.customerReaction.${value}`, { ns: 'workshop' }),
  }))
}

/** The reactions that fit a recorded decision. The same rule the backend applies (AUT-355). */
const REACTIONS_FOR_DECISION: Record<EstimateDecision, ReadonlyArray<CustomerReaction>> = {
  APPROVED: ['AGREED', 'QUESTIONED'],
  DECLINED: ['DECLINED', 'QUESTIONED', 'CALLBACK_REQUESTED'],
}

/** The reaction choices for a decision: an approval is not answered with a refusal, and a refusal not with agreement. */
export function reactionOptionsFor(
  decision: EstimateDecision,
): ReadonlyArray<{ value: CustomerReaction; label: string }> {
  const allowed = REACTIONS_FOR_DECISION[decision]
  return customerReactionOptions().filter((option) => allowed.includes(option.value))
}

export function formatEstimateMoney(value: string | null | undefined): string {
  return value == null ? '—' : formatCurrency(Number(value))
}

const NOTE_MIN_LENGTH = 3
const NOTE_MAX_LENGTH = 500

/** The status key a `StatusBadge` colours an estimate version by: an expired one stands out. */
export function estimateStatusTone(status: WorkshopEstimateStatus): string {
  return status === 'EXPIRED' ? 'ESTIMATE_EXPIRED' : status
}

/** Status of one estimate version, as the version rows of the work order name it. */
export function estimateVersionStatusLabel(status: WorkshopEstimateStatus): string {
  return workshopT(`estimateCard.status.${status}`)
}

/** The derived badge of the estimate, next to its number. The order itself has no estimate status. */
export function estimateBadgeLabel(status: WorkshopEstimateStatus): string {
  return i18n.t(`estimateDecision.badge.${status}`, { ns: 'workshop' })
}

/** Decision and storage time less than this apart count as the same moment. */
const SAME_MOMENT_MS = 60_000

function approvalT(key: string, values: Record<string, unknown>): string {
  return workshopT(`estimateDecision.approval.${key}`, values)
}

/** Who took down an advisor decision, and when if that was later than the decision itself. */
function describeRecording(approval: EstimateApprovalSummary): string {
  const later = Math.abs(Date.parse(approval.recorded_at) - Date.parse(approval.decided_at)) >= SAME_MOMENT_MS
  const values = { name: approval.recorded_by_name, at: formatDateTime(approval.recorded_at) }
  if (approval.recorded_by_name) return approvalT(later ? 'recordedLaterBy' : 'recordedBy', values)
  return later ? approvalT('recordedLater', values) : ''
}

/**
 * One line about a decision: how, when and by whom. A customer link decision is never called digitally signed; an
 * advisor-recorded one also names who recorded it.
 */
export function describeApproval(approval: EstimateApprovalSummary): string {
  const at = formatDateTime(approval.decided_at)
  if (approval.channel === 'AUTOSIGN') {
    const signed = approvalT('autosign', { at })
    return approval.customer_name ? `${signed} · ${approval.customer_name}` : signed
  }
  const outcome = approval.decision === 'APPROVED' ? 'approved' : 'declined'
  const headline = approvalT(`headline.${approval.channel}.${outcome}`, { at })
  const decided = approval.customer_name
    ? approvalT('byCustomer', { headline, name: approval.customer_name })
    : headline
  if (approval.channel === 'LINK') return decided
  // AUT-4737: a version approved without ever being sent says so, with the amount agreed.
  const amount = approval.without_send ? formatEstimateMoney(approval.amount_quoted_gross) : ''
  const notSent = approval.without_send ? approvalT('notSent', {}) : ''
  return [decided, amount, describeRecording(approval), notSent].filter(Boolean).join(' · ')
}

/** A link or signature approval came from the customer, so only the customer can withdraw it (AUT-3892). */
export function needsCustomerRevocation(approval: EstimateApprovalSummary): boolean {
  return approval.decision === 'APPROVED' && (approval.channel === 'LINK' || approval.channel === 'AUTOSIGN')
}

const REVOKE_ERROR_CODES = [
  'ESTIMATE_CUSTOMER_REVOCATION_REQUIRED',
  'ESTIMATE_DECISION_CHANGED',
  'ESTIMATE_DECISION_NOT_LATEST',
  'ESTIMATE_DECISION_ORDER_COMPLETED',
  'ESTIMATE_DECISION_PARTIAL',
  'ESTIMATE_ROLE_FORBIDDEN',
] as const

export function revokeDecisionErrorMessages(): Readonly<Record<string, string>> {
  return buildErrorTable(REVOKE_ERROR_CODES, 'estimateDecision.errors.revoke')
}

/** Normalises what the advisor typed into a gross amount with two decimals, or returns null when it is not one. */
export function normalizeGrossAmount(input: string): string | null {
  const result = validateLineNumber('price', input)
  return result.ok && result.value !== null ? result.value.toFixed(2) : null
}

/** A stored amount as the text an amount field is prefilled with: decimal comma, two decimals. */
export function formatGrossAmountInput(value: string | null | undefined): string {
  return value == null ? '' : Number(value).toFixed(2).replace('.', ',')
}

export function isSameGrossAmount(quoted: string, total: string | null | undefined): boolean {
  if (total == null) return false
  return Number(quoted) === Number(total)
}

export function isRecordableNote(note: string): boolean {
  const length = note.trim().length
  return length >= NOTE_MIN_LENGTH && length <= NOTE_MAX_LENGTH
}

const CUSTOMER_NAME_MIN_LENGTH = 2
const CUSTOMER_NAME_MAX_LENGTH = 120

/** What the customer entered on the device at the counter (AUT-1931). Only the in-person channel has it. */
export interface CounterProofInput {
  channel: AdvisorChannel | ''
  name: string
  confirmed: boolean
}

export function isCounterChannel(channel: AdvisorChannel | ''): boolean {
  return channel === 'IN_PERSON'
}

export function isCustomerNameValid(name: string): boolean {
  const length = name.trim().length
  return length >= CUSTOMER_NAME_MIN_LENGTH && length <= CUSTOMER_NAME_MAX_LENGTH
}

/** The customer's name and confirmation on the device, once both are given for an in-person decision. */
export function counterProofOf(input: CounterProofInput): { customer_name: string; customer_confirmed: true } | null {
  if (!isCounterChannel(input.channel) || !input.confirmed || !isCustomerNameValid(input.name)) return null
  return { customer_name: input.name.trim(), customer_confirmed: true }
}

/** What the form knows about the counter confirmation: the proof, and whether it is ready to be sent. */
export function counterState(input: CounterProofInput) {
  const proof = counterProofOf(input)
  const started = isCounterChannel(input.channel) && (input.name.trim() !== '' || input.confirmed)
  return { proof, noteOptional: proof !== null, usable: proof !== null || !started }
}

export interface DecisionFormValues {
  decision: EstimateDecision
  channel: AdvisorChannel
  amount: string
  note: string
  reaction: CustomerReaction | ''
  decidedAt: string
  proof: ReturnType<typeof counterProofOf>
  /** AUT-3886: the tasks the customer left out. */
  declinedKeys?: string[]
}

/** The request body: optional parts are left out, never sent empty. */
export function buildDecisionBody(values: DecisionFormValues) {
  const note = values.note.trim()
  return {
    decision: values.decision,
    channel: values.channel,
    amount_quoted_gross: values.amount,
    ...(note !== '' ? { note } : {}),
    ...(values.proof ?? {}),
    ...(values.reaction !== '' ? { customer_reaction: values.reaction } : {}),
    ...(values.decidedAt !== '' ? { decided_at: new Date(values.decidedAt).toISOString() } : {}),
    ...(values.declinedKeys?.length ? { declined_task_keys: values.declinedKeys } : {}),
  }
}

/** The note is required unless the customer proved the decision on the device. A given note keeps its length rules. */
export function isNoteAcceptable(note: string, proofGiven: boolean): boolean {
  if (note.trim() === '') return proofGiven
  return isRecordableNote(note)
}

/** Why a dialog cannot be saved yet (workshop, `estimateDecision.blocked.*`), in the order of the fields. */
export type EstimateFormBlocker = 'decision' | 'channel' | 'reaction' | 'amount' | 'counter' | 'noteMissing' | 'noteTooLong' | 'tasks'

function noteBlocker(note: string, proofGiven: boolean): EstimateFormBlocker | null {
  if (isNoteAcceptable(note, proofGiven)) return null
  return note.trim().length > NOTE_MAX_LENGTH ? 'noteTooLong' : 'noteMissing'
}

export function decisionBlocker(form: {
  decision: EstimateDecision | ''
  channel: AdvisorChannel | ''
  amountMatches: boolean
  note: string
  noteOptional: boolean
  counterUsable: boolean
  /** AUT-3886: every task of the estimate is unticked. */
  nothingSelected?: boolean
}): EstimateFormBlocker | null {
  if (form.decision === '') return 'decision'
  if (form.channel === '') return 'channel'
  if (form.nothingSelected) return 'tasks'
  if (!form.amountMatches) return 'amount'
  if (!form.counterUsable) return 'counter'
  return noteBlocker(form.note, form.noteOptional)
}

export function overrunNoticeBlocker(form: {
  channel: AdvisorChannel | ''
  reaction: CustomerReaction | ''
  amountMatches: boolean
  note: string
}): EstimateFormBlocker | null {
  if (form.channel === '') return 'channel'
  if (form.reaction === '') return 'reaction'
  if (!form.amountMatches) return 'amount'
  return noteBlocker(form.note, false)
}

const RECORD_DECISION_ERROR_CODES = [
  'ESTIMATE_NOTE_REQUIRED',
  'ESTIMATE_CUSTOMER_PROOF_INCOMPLETE',
  'ESTIMATE_CUSTOMER_PROOF_CHANNEL',
  'ESTIMATE_VERSION_NOT_SENT',
  'ESTIMATE_VERSION_SUPERSEDED',
  'ESTIMATE_VERSION_EXPIRED',
  'ESTIMATE_VERSION_ALREADY_DECIDED',
  'ESTIMATE_VERSION_NOT_DECIDABLE',
  'ESTIMATE_REACTION_MISMATCH',
  'ESTIMATE_AMOUNT_MISMATCH',
  'ESTIMATE_DECISION_TIME_INVALID',
  'ESTIMATE_DECISION_CONFLICT',
  'ESTIMATE_ORDER_CLOSED',
  'ESTIMATE_ROLE_FORBIDDEN',
  'ESTIMATE_TASK_ALREADY_STARTED',
  'ESTIMATE_TASK_MANDATORY',
  'ESTIMATE_SELECTION_EMPTY',
  'ESTIMATE_SELECTION_INVALID',
] as const

const OVERRUN_NOTICE_ERROR_CODES = [
  'OVERRUN_NOT_DETECTED',
  'OVERRUN_ALREADY_NOTIFIED',
  'OVERRUN_NO_BASELINE',
  'OVERRUN_AMOUNT_MISMATCH',
  'WORKSHOP_ORDER_CLOSED',
  'ESTIMATE_ROLE_FORBIDDEN',
] as const

function buildErrorTable(codes: readonly string[], prefix: string): Readonly<Record<string, string>> {
  return Object.fromEntries(
    codes.map((code) => [code, workshopT(`${prefix}.${code}`)]),
  )
}

export function recordDecisionErrorMessages(): Readonly<Record<string, string>> {
  return buildErrorTable(RECORD_DECISION_ERROR_CODES, 'estimateDecision.errors.record')
}

export function overrunNoticeErrorMessages(): Readonly<Record<string, string>> {
  return buildErrorTable(OVERRUN_NOTICE_ERROR_CODES, 'estimateDecision.errors.overrun')
}

/** The message for a failed request: the code table first, then the generic text. */
export function messageForErrorCode(
  table: Readonly<Record<string, string>>,
  code: string | undefined,
  fallback: string,
): string {
  return (code && table[code]) || fallback
}
