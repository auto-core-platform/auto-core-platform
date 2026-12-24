import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import type { CommunicationEventSummary } from '@/api/customer-consent'
import type { PrivacyControllerState, PrivacyReceipt, PrivacyRequest } from '@/api/customer-privacy-declarations'
import {
  buildConsentTimeline,
  describePrivacyAttempt,
  notAppliedFields,
  privacyCardStatus,
  signatureSources,
} from './privacy-declaration-view'

const RECEIPT: PrivacyReceipt = {
  id: 'rec-1',
  templateVersionId: 'v1',
  versionNumber: 1,
  noticeTextVersion: '2026-12-v1',
  language: 'de',
  suppliedAt: '2026-12-02T10:00:00.000Z',
  source: 'SIGNATURE',
  deliveryChannel: 'TABLET',
  signatureRequestId: 'req-1',
  recordedByName: null,
  fields: [
    { purpose: 'NEWSLETTER', channel: 'EMAIL', outcome: 'GRANTED' },
    { purpose: 'SERVICE_REMINDER', channel: 'EMAIL', outcome: 'NOT_APPLIED_NEWER_CHOICE' },
    { purpose: 'SEASONAL_OFFERS', channel: 'POST', outcome: 'NOT_APPLIED_NO_CONTACT' },
  ],
}

function state(overrides: Partial<PrivacyControllerState>): PrivacyControllerState {
  return {
    controllerLegalEntityId: 'le-1',
    controllerName: 'Autohaus Nord GmbH',
    customerType: 'PRIVATE',
    currentVersion: null,
    paperVersions: [],
    newVersionOpen: false,
    receipts: [],
    requests: [],
    ...overrides,
  }
}

function event(id: string, status: string, recordedAt: string): CommunicationEventSummary {
  return {
    id,
    channel: 'EMAIL',
    purpose: 'NEWSLETTER',
    status,
    sequence: 1,
    recorded_at: recordedAt,
    occurred_at: recordedAt,
    source: 'PROFILE',
    revoked_at: null,
  }
}

describe('privacyCardStatus', () => {
  it('names the four states of the card: never signed, current, new edition open and request open', () => {
    expect(privacyCardStatus(state({})).kind).toBe('never')
    expect(privacyCardStatus(state({ receipts: [RECEIPT] })).kind).toBe('current')
    expect(privacyCardStatus(state({ receipts: [RECEIPT], newVersionOpen: true })).kind).toBe('newVersionOpen')
    const open = {
      id: 'req-2',
      status: 'SENT' as const,
      channel: 'TABLET' as const,
      templateVersionId: 'v1',
      createdAt: '2026-12-03T10:00:00.000Z',
      sentAt: null,
      signedAt: null,
      cancelReason: null,
      errorType: null,
      integrityAlert: false,
    }
    expect(privacyCardStatus(state({ receipts: [RECEIPT], requests: [open] }))).toEqual({ kind: 'requestOpen', request: open })
  })
})

describe('notAppliedFields', () => {
  it('lists only the fields the signature did not apply', () => {
    expect(notAppliedFields(RECEIPT).map((field) => field.outcome)).toEqual(['NOT_APPLIED_NEWER_CHOICE', 'NOT_APPLIED_NO_CONTACT'])
  })
})

describe('buildConsentTimeline', () => {
  it('orders receipts, grants and revocations newest first, with the grant of a signature before its receipt', () => {
    const timeline = buildConsentTimeline(
      [event('grant', 'GRANTED', '2026-12-02T10:00:00.000Z'), event('revoke', 'REVOKED', '2026-12-05T09:00:00.000Z')],
      [RECEIPT],
    )

    expect(timeline.map((entry) => entry.id)).toEqual(['revoke', 'grant', 'rec-1'])
  })
})

describe('signatureSources', () => {
  it('collects each signature request once and ignores other sources', () => {
    expect(
      signatureSources([
        { source: 'SIGNATURE', signature_request_id: 'req-1' },
        { source: 'SIGNATURE', signature_request_id: 'req-1' },
        { source: 'PROFILE', signature_request_id: null },
        { source: null, signature_request_id: null },
        { source: 'SIGNATURE', signature_request_id: 'req-2' },
      ]),
    ).toEqual(['req-1', 'req-2'])
  })
})

describe('describePrivacyAttempt', () => {
  const t = ((key: string, values?: { reason?: string }) => [key, values?.reason].filter(Boolean).join('|')) as unknown as TFunction<'customers'>
  const attempt = (overrides: Partial<PrivacyRequest>): PrivacyRequest => ({
    id: 'req-3',
    status: 'FAILED',
    channel: 'LINK_EMAIL',
    templateVersionId: 'v1',
    createdAt: '2026-12-03T10:00:00.000Z',
    sentAt: null,
    signedAt: null,
    cancelReason: null,
    errorType: null,
    integrityAlert: false,
    ...overrides,
  })

  it('names the result and a known reason for every unsuccessful status', () => {
    expect(describePrivacyAttempt(attempt({ errorType: 'CLIENT_UNKNOWN' }), t)).toBe('privacy.attempt.failed|privacy.attempt.failureReason.CLIENT_UNKNOWN')
    expect(describePrivacyAttempt(attempt({ errorType: 'PROVIDER_REJECTED' }), t)).toBe('privacy.attempt.rejected|privacy.attempt.failureReason.PROVIDER_REJECTED')
    expect(describePrivacyAttempt(attempt({ status: 'EXPIRED' }), t)).toBe('privacy.attempt.expired')
    expect(describePrivacyAttempt(attempt({ status: 'CANCELLED', cancelReason: 'WITHDRAWN' }), t)).toBe('privacy.attempt.cancelled|privacy.attempt.cancelReason.WITHDRAWN')
  })

  it('never passes an unknown code through', () => {
    expect(describePrivacyAttempt(attempt({ errorType: 'DOCUMENT_HASH_MISMATCH' }), t)).toBe('privacy.attempt.failed|privacy.attempt.failureReason.OTHER')
    expect(describePrivacyAttempt(attempt({ status: 'CANCELLED', cancelReason: 'SOMETHING' }), t)).toBe('privacy.attempt.cancelled|privacy.attempt.cancelReason.OTHER')
  })
})
