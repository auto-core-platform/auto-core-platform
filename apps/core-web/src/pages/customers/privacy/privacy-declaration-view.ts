import type { TFunction } from 'i18next'

import type { CommunicationEventSummary } from '@/api/customer-consent'
import type { PrivacyControllerState, PrivacyReceipt, PrivacyRequest } from '@/api/customer-privacy-declarations'
import { openPrivacyRequest } from '@/features/actions/customer-privacy-actions'
import { getErrorBody } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

/** What the card says about the controller's declaration; an open request wins over the receipt. */
export type PrivacyCardStatus =
  | { kind: 'requestOpen'; request: PrivacyRequest }
  | { kind: 'newVersionOpen'; receipt: PrivacyReceipt }
  | { kind: 'current'; receipt: PrivacyReceipt }
  | { kind: 'never' }

export function privacyCardStatus(state: PrivacyControllerState): PrivacyCardStatus {
  const request = openPrivacyRequest(state)
  if (request) return { kind: 'requestOpen', request }
  const receipt = state.receipts[0]
  if (!receipt) return { kind: 'never' }
  return state.newVersionOpen ? { kind: 'newVersionOpen', receipt } : { kind: 'current', receipt }
}

const NOT_APPLIED = new Set(['NOT_APPLIED_NEWER_CHOICE', 'NOT_APPLIED_NO_CONTACT'])

/** The per-field outcomes of a receipt the signature did not apply, so the advisor sees why a choice is missing. */
export function notAppliedFields(receipt: PrivacyReceipt): PrivacyReceipt['fields'] {
  return receipt.fields.filter((field) => NOT_APPLIED.has(field.outcome))
}

/** The reason a signed field was not applied, in words for the advisor. */
export function notAppliedReason(outcome: string, t: TFunction<'customers'>): string {
  return outcome === 'NOT_APPLIED_NO_CONTACT'
    ? t('privacy.notApplied.NOT_APPLIED_NO_CONTACT')
    : t('privacy.notApplied.NOT_APPLIED_NEWER_CHOICE')
}

export type TimelineEntry =
  | { kind: 'receipt'; id: string; at: string; receipt: PrivacyReceipt }
  | { kind: 'event'; id: string; at: string; event: CommunicationEventSummary }

/**
 * Receipts, grants and revocations of one controller, newest first. At the same time a ledger entry stands before the
 * receipt that brought it, so the list reads receipt → grants when read from the bottom up.
 */
export function buildConsentTimeline(
  events: readonly CommunicationEventSummary[],
  receipts: readonly PrivacyReceipt[],
): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    ...events.map((event): TimelineEntry => ({ kind: 'event', id: event.id, at: event.recorded_at, event })),
    ...receipts.map((receipt): TimelineEntry => ({ kind: 'receipt', id: receipt.id, at: receipt.suppliedAt, receipt })),
  ]
  const rank = (entry: TimelineEntry) => (entry.kind === 'event' ? 1 : 0)
  return entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || rank(b) - rank(a))
}

/** The distinct signature requests that recorded the latest entry of a matrix cell, newest decision first. */
export function signatureSources(
  rows: ReadonlyArray<{ source?: string | null; signature_request_id?: string | null }>,
): string[] {
  const ids = rows.flatMap((row) => (row.source === 'SIGNATURE' && row.signature_request_id ? [row.signature_request_id] : []))
  return [...new Set(ids)]
}

const FAILURE_REASONS = [
  'PROVIDER_REJECTED',
  'CLIENT_UNKNOWN',
  'DOCUMENT_TOO_LARGE',
  'EXTERNAL_LINKS_DISABLED',
  'PROVIDER_EMAIL_FAILED',
  'PROVIDER_UNAVAILABLE',
  'CONNECTION_UNAVAILABLE',
  'TEMPLATE_MISSING',
] as const

const CANCEL_REASONS = ['WITHDRAWN', 'TEMPLATE_SUPERSEDED', 'CUSTOMER_ERASED'] as const

const oneOf = <T extends string>(known: readonly T[], value: string | null): T | 'OTHER' =>
  known.find((entry) => entry === value) ?? 'OTHER'

/** One line about an unsuccessful request: date, channel, result and reason, never a raw code. */
export function describePrivacyAttempt(request: PrivacyRequest, t: TFunction<'customers'>): string {
  const values = {
    date: formatDateTime(request.sentAt ?? request.createdAt),
    channel: t(`privacy.attempt.channel.${request.channel}`),
  }
  if (request.status === 'EXPIRED') return t('privacy.attempt.expired', values)
  if (request.status === 'CANCELLED') {
    const reason = t(`privacy.attempt.cancelReason.${oneOf(CANCEL_REASONS, request.cancelReason)}`)
    return t('privacy.attempt.cancelled', { ...values, reason })
  }
  const type = oneOf(FAILURE_REASONS, request.errorType)
  const reason = t(`privacy.attempt.failureReason.${type}`)
  return type === 'PROVIDER_REJECTED'
    ? t('privacy.attempt.rejected', { ...values, reason })
    : t('privacy.attempt.failed', { ...values, reason })
}

/** A readable message for an API error code of the privacy routes; the generic one otherwise. */
export function describePrivacyError(error: unknown, t: TFunction<'customers'>): string {
  const code = getErrorBody(error)?.code
  const key = code ? `privacy.errors.${code}` : null
  if (key && t(key as never, { defaultValue: '' })) return t(key as never)
  return t('privacy.errors.generic')
}
