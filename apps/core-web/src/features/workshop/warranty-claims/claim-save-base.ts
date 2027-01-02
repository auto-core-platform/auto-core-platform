import type { UpdateWarrantyClaimPayload, WarrantyClaim, WarrantyClaimStatus } from '@/api/types'
import {
  draftFromClaim,
  isWarrantyClaimContentEditable,
  parseClaimedAmount,
  type WarrantyClaimDraft,
} from './warranty-claim-form'

/** AUT-4236: the values of a claim as the server last gave them to this editor. A save sends those it changes. */
export type ClaimBase = NonNullable<UpdateWarrantyClaimPayload['base']>

export type DraftField = keyof WarrantyClaimDraft

function amountOf(value: string | number | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value)
}

export function claimValues(claim: WarrantyClaim): Required<ClaimBase> {
  return {
    status: claim.status,
    type: claim.type,
    complaint: claim.complaint,
    causeCorrection: claim.causeCorrection,
    claimedAmountNet: amountOf(claim.claimedAmountNet),
    lineItemIds: claim.lines.map((line) => line.workshopTaskLineItemId),
    data: claim.data ?? {},
    causingPartLineItemId: claim.causingPartLineItemId,
    mainLabourLineItemId: claim.mainLabourLineItemId,
    approvedAmountNet: amountOf(claim.approvedAmountNet),
    differenceBearer: claim.differenceBearer,
    externalReference: claim.externalReference,
    decisionDate: claim.decisionDate,
    decisionNote: claim.decisionNote,
    submitByDate: claim.submitByDate,
    followUpDate: claim.followUpDate,
  }
}

function sentFields(payload: UpdateWarrantyClaimPayload): Array<keyof ClaimBase> {
  return Object.keys(payload).filter((key) => key !== 'status' && key !== 'base') as Array<keyof ClaimBase>
}

function pick(values: ClaimBase, fields: ReadonlyArray<keyof ClaimBase>): ClaimBase {
  return Object.fromEntries(fields.map((field) => [field, values[field]])) as ClaimBase
}

/** What a status change is decided on, sent along even when it does not change it. */
const DECIDED_ON: ReadonlyArray<keyof ClaimBase> = [
  'type',
  'complaint',
  'causeCorrection',
  'claimedAmountNet',
  'lineItemIds',
  'data',
  'causingPartLineItemId',
  'mainLabourLineItemId',
]

/** The state the sent changes started from. */
export function baseFor(base: ClaimBase, payload: UpdateWarrantyClaimPayload): ClaimBase {
  return pick(base, ['status', ...sentFields(payload), ...(payload.status ? DECIDED_ON : [])])
}

/**
 * What the server may clear on its own with a save: removed lines and a closed difference drop choices.
 * Only a cleared value is taken over; another person's new one stays unknown to the base.
 */
function cleared(payload: UpdateWarrantyClaimPayload, values: ClaimBase): Array<keyof ClaimBase> {
  const amounts = ['approvedAmountNet', 'claimedAmountNet', 'type', 'status']
  const dropped: Array<keyof ClaimBase> = [
    ...(payload.lineItemIds ? (['causingPartLineItemId', 'mainLabourLineItemId'] as const) : []),
    ...(amounts.some((field) => field in payload) ? (['differenceBearer'] as const) : []),
  ]
  return dropped.filter((field) => values[field] === null)
}

/**
 * The base after a save: only the saved fields take the answered values. Another person's change to a field
 * this editor did not send stays unknown to the base, so a later edit of that field is still refused.
 */
export function baseAfterSave(base: ClaimBase, payload: UpdateWarrantyClaimPayload, saved: WarrantyClaim): ClaimBase {
  const values = claimValues(saved)
  return { ...base, ...pick(values, ['status', ...sentFields(payload), ...cleared(payload, values)]) }
}

/** After a save whose answer was lost: the sent values the claim now holds were stored by that save. */
export function baseAfterUnanswered(base: ClaimBase, payload: UpdateWarrantyClaimPayload, claim: WarrantyClaim): ClaimBase {
  const values = claimValues(claim)
  const sent: Array<keyof ClaimBase> = [...sentFields(payload), ...(payload.status ? (['status'] as const) : [])]
  const stored = sent.filter((field) => same(values[field], payload[field]))
  return { ...base, ...pick(values, stored.length > 0 ? [...stored, ...cleared(payload, values)] : []) }
}

/** One text for values the claim stores the same way. */
function comparable(value: unknown): string {
  if (Array.isArray(value)) return JSON.stringify([...value].sort())
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .map(([key, entry]) => [key, String(entry).trim()])
      .filter(([, entry]) => entry !== '')
    return JSON.stringify(entries.sort(([a], [b]) => a.localeCompare(b)))
  }
  return JSON.stringify(typeof value === 'string' ? value.trim() : (value ?? ''))
}

const same = (a: unknown, b: unknown) => comparable(a) === comparable(b)

function baseField(field: DraftField): keyof ClaimBase {
  return BASE_FIELD[field] ?? (field as keyof ClaimBase)
}

/** Two draft values that save the same: amounts count by their number, not by how they are typed. */
function sameEntry(field: DraftField, a: unknown, b: unknown): boolean {
  if (field !== 'claimedAmount' && field !== 'approvedAmount') return same(a, b)
  const [left, right] = [parseClaimedAmount(String(a)), parseClaimedAmount(String(b))]
  return left.valid && right.valid ? left.value === right.value : same(a, b)
}

const BASE_FIELD: Partial<Record<DraftField, keyof ClaimBase>> = {
  claimedAmount: 'claimedAmountNet',
  approvedAmount: 'approvedAmountNet',
}

const CONTENT_FIELDS: ReadonlySet<DraftField> = new Set([
  'type',
  'complaint',
  'causeCorrection',
  'claimedAmount',
  'lineItemIds',
  'data',
  'causingPartLineItemId',
  'mainLabourLineItemId',
])

/** The promised amount and its bearer belong to an approval: only a claim open for one takes them. */
const APPROVAL_FIELDS: ReadonlySet<DraftField> = new Set(['approvedAmount', 'differenceBearer'])

export function canStillEdit(field: DraftField, status: WarrantyClaimStatus): boolean {
  if (CONTENT_FIELDS.has(field)) return isWarrantyClaimContentEditable(status)
  if (APPROVAL_FIELDS.has(field)) return status === 'SUBMITTED_EXTERNALLY' || status === 'APPROVED'
  return status !== 'CLOSED'
}

export type ClaimEditState = {
  latest: WarrantyClaimDraft
  saved: WarrantyClaimDraft
  base: ClaimBase
}

/** The own entries with another value than the claim's `theirs`. */
export function differingFields(
  own: WarrantyClaimDraft,
  theirs: WarrantyClaimDraft,
  fields: ReadonlyArray<DraftField>,
): DraftField[] {
  return fields.filter((field) => !sameEntry(field, own[field], theirs[field]))
}

/**
 * Brings a refused editor up to the reloaded claim. Untouched fields take the new values and the own entries
 * stay. `conflicts` are the own entries that must not be saved without asking: somebody else wrote over them
 * or they are locked by now, and, once the claim has another status, every one of them. `refused` are the
 * entries of a refused status dialog: they were meant for that status change, so they are asked about too.
 */
export function reloadEditState(
  state: ClaimEditState,
  claim: WarrantyClaim,
  refused: ReadonlyArray<DraftField> = [],
): ClaimEditState & { conflicts: DraftField[]; statusMoved: boolean } {
  const server = draftFromClaim(claim)
  const base = claimValues(claim)
  const latest: Record<string, unknown> = { ...state.latest }
  const conflicts: DraftField[] = []
  const statusMoved = state.base.status !== claim.status
  for (const field of Object.keys(server) as DraftField[]) {
    if (same(state.latest[field], state.saved[field])) {
      latest[field] = server[field]
      continue
    }
    const key = baseField(field)
    const ask =
      statusMoved || refused.includes(field) || !same(state.base[key], base[key]) || !canStillEdit(field, claim.status)
    if (ask && !sameEntry(field, state.latest[field], server[field])) conflicts.push(field)
  }
  return { latest: latest as WarrantyClaimDraft, saved: server, base, conflicts, statusMoved }
}

/**
 * Takes over the draft of an editor that was refused after this one came up. What was typed or saved here
 * since `mounted` stays; everything else, and what the values started from, comes from the refused editor.
 */
export function takeOverEditState(
  refused: ClaimEditState,
  own: ClaimEditState,
  mounted: WarrantyClaimDraft,
): ClaimEditState {
  const fields = Object.keys(own.latest) as DraftField[]
  const savedHere = fields.filter((field) => !same(own.saved[field], mounted[field]))
  const typedHere = fields.filter((field) => !same(own.latest[field], own.saved[field]))
  const from = <T extends object>(source: T, keys: ReadonlyArray<keyof T>) =>
    Object.fromEntries(keys.map((key) => [key, source[key]])) as Partial<T>
  return {
    latest: { ...refused.latest, ...from(own.latest, [...savedHere, ...typedHere]) },
    saved: { ...refused.saved, ...from(own.saved, savedHere) },
    base: { ...refused.base, ...from(own.base, savedHere.map(baseField)) },
  }
}
