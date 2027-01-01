import type { UpdateWarrantyClaimPayload, WarrantyClaim, WarrantyClaimStatus } from '@/api/types'
import { draftFromClaim, isWarrantyClaimContentEditable, type WarrantyClaimDraft } from './warranty-claim-form'

/** AUT-4236: the values of a claim as the server last gave them to this editor. A save sends those it changes. */
export type ClaimBase = NonNullable<UpdateWarrantyClaimPayload['base']>

export type DraftField = keyof WarrantyClaimDraft

function amountOf(value: string | number | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value)
}

export function claimValues(claim: WarrantyClaim): Required<ClaimBase> {
  return {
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
  }
}

function sentFields(payload: UpdateWarrantyClaimPayload): Array<keyof ClaimBase> {
  return Object.keys(payload).filter((key) => key !== 'status' && key !== 'base') as Array<keyof ClaimBase>
}

function pick(values: ClaimBase, fields: ReadonlyArray<keyof ClaimBase>): ClaimBase {
  return Object.fromEntries(fields.map((field) => [field, values[field]])) as ClaimBase
}

/** The values the sent changes started from. */
export function baseFor(base: ClaimBase, payload: UpdateWarrantyClaimPayload): ClaimBase {
  return pick(base, sentFields(payload))
}

/** What the server may change on its own with a save: removed lines and a closed difference clear choices. */
function sideEffects(payload: UpdateWarrantyClaimPayload): Array<keyof ClaimBase> {
  const amounts = ['approvedAmountNet', 'claimedAmountNet', 'type', 'status']
  return [
    ...(payload.lineItemIds ? (['causingPartLineItemId', 'mainLabourLineItemId'] as const) : []),
    ...(amounts.some((field) => field in payload) ? (['differenceBearer'] as const) : []),
  ]
}

/**
 * The base after a save: only the saved fields take the answered values. Another person's change to a field
 * this editor did not send stays unknown to the base, so a later edit of that field is still refused.
 */
export function baseAfterSave(base: ClaimBase, payload: UpdateWarrantyClaimPayload, saved: WarrantyClaim): ClaimBase {
  return { ...base, ...pick(claimValues(saved), [...sentFields(payload), ...sideEffects(payload)]) }
}

/** One text for values the claim stores the same way. */
function comparable(value: unknown): string {
  if (Array.isArray(value)) return JSON.stringify([...value].sort())
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, entry]) => String(entry).trim() !== '')
    return JSON.stringify(entries.sort(([a], [b]) => a.localeCompare(b)))
  }
  return JSON.stringify(typeof value === 'string' ? value.trim() : (value ?? ''))
}

const same = (a: unknown, b: unknown) => comparable(a) === comparable(b)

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

export function canStillEdit(field: DraftField, status: WarrantyClaimStatus): boolean {
  return CONTENT_FIELDS.has(field) ? isWarrantyClaimContentEditable(status) : status !== 'CLOSED'
}

export type ClaimEditState = {
  latest: WarrantyClaimDraft
  saved: WarrantyClaimDraft
  base: ClaimBase
}

/**
 * Brings a refused editor up to the reloaded claim. Untouched fields take the new values and the own entries
 * stay. `conflicts` are the own entries somebody else wrote over, or that are locked by now.
 */
export function reloadEditState(state: ClaimEditState, claim: WarrantyClaim): ClaimEditState & { conflicts: DraftField[] } {
  const server = draftFromClaim(claim)
  const base = claimValues(claim)
  const latest: Record<string, unknown> = { ...state.latest }
  const conflicts: DraftField[] = []
  for (const field of Object.keys(server) as DraftField[]) {
    if (same(state.latest[field], state.saved[field])) {
      latest[field] = server[field]
      continue
    }
    const key = BASE_FIELD[field] ?? (field as keyof ClaimBase)
    const overtaken = !same(state.base[key], base[key]) || !canStillEdit(field, claim.status)
    if (overtaken && !same(state.latest[field], server[field])) conflicts.push(field)
  }
  return { latest: latest as WarrantyClaimDraft, saved: server, base, conflicts }
}
