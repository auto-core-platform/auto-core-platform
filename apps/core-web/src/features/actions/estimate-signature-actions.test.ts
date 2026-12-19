import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { SignatureOptions, SignatureRequest } from '@/api/estimate-signature'
import { ENTITY_ACTION_IDS as ids } from './entity-action'
import {
  createEstimateSignatureActions,
  type EstimateSignatureContext,
  type EstimateSignatureRecord,
} from './estimate-signature-actions'

const t = ((key: string) => key) as TFunction<'workshop'>
const NOW = Date.parse('2026-10-12T10:00:00.000Z')
const actions = createEstimateSignatureActions(t, (id) => `/workshop/orders/${id}`, () => NOW)
const find = (id: string) => {
  const action = actions.find((candidate) => candidate.id === id)
  if (!action) throw new Error(`missing action ${id}`)
  return action
}

const OPTIONS: SignatureOptions = {
  connection: 'READY',
  tablets: [{ id: 't1', name: 'Tablet', active: true, type: 'CLIENT' }],
  tabletsUnavailable: false,
  defaultClientId: 't1',
  customerHasEmail: true,
}

function request(overrides: Partial<SignatureRequest> = {}): SignatureRequest {
  return {
    id: 'r1',
    kind: 'WORKSHOP_ESTIMATE',
    channel: 'LINK_EMAIL',
    status: 'SENT',
    cancelReason: null,
    recipientEmail: null,
    signeeName: null,
    createdAt: '2026-10-10T08:00:00.000Z',
    sentAt: '2026-10-10T08:00:00.000Z',
    signedAt: null,
    expiredAt: null,
    cancelledAt: null,
    lateSignatureAt: null,
    integrityAlertAt: null,
    lastObservedAt: null,
    lastErrorType: null,
    lastErrorCode: null,
    remindCount: 0,
    lastRemindedAt: null,
    hasSignedDocument: false,
    ...overrides,
  }
}

function record(overrides: Partial<EstimateSignatureRecord> = {}): EstimateSignatureRecord {
  return {
    orderId: 'o1',
    version: { id: 'v1', version: 1, status: 'SENT', pdfReady: true },
    request: null,
    options: OPTIONS,
    orderOpen: true,
    ...overrides,
  }
}

const admin = accessForRole('ADMIN')
const reason = (id: string, rec: EstimateSignatureRecord) => find(id).unavailableReason?.(rec)

describe('estimate signature actions', () => {
  it('enables the three send actions for a sent version without a request', () => {
    for (const id of [ids.estimateSignatureTablet, ids.estimateSignatureLinkEmail, ids.estimateSignatureLinkHandout]) {
      expect(find(id).isEnabled(record())).toBe(true)
      expect(reason(id, record())).toBeUndefined()
    }
  })

  it('names the reason when there is no connection, a pause or a pending PDF', () => {
    const none = record({ options: { ...OPTIONS, connection: 'NONE', tablets: [] } })
    expect(find(ids.estimateSignatureTablet).isEnabled(none)).toBe(false)
    expect(reason(ids.estimateSignatureTablet, none)).toBe('estimateSignature.reasons.noConnection')
    expect(reason(ids.estimateSignatureLinkEmail, record({ options: { ...OPTIONS, connection: 'PAUSED' } }))).toBe(
      'estimateSignature.reasons.paused',
    )
    const pending = record({ version: { id: 'v1', version: 1, status: 'SENT', pdfReady: false } })
    expect(reason(ids.estimateSignatureLinkHandout, pending)).toBe('estimateSignature.reasons.pdfPending')
  })

  it('blocks the tablet without an active tablet and the email link without an address, but not the handout', () => {
    const noTablet = record({ options: { ...OPTIONS, tablets: [{ id: 't1', name: 'T', active: false, type: 'CLIENT' }] } })
    expect(reason(ids.estimateSignatureTablet, noTablet)).toBe('estimateSignature.reasons.noTablet')
    const noEmail = record({ options: { ...OPTIONS, customerHasEmail: false } })
    expect(find(ids.estimateSignatureLinkEmail).isEnabled(noEmail)).toBe(false)
    expect(reason(ids.estimateSignatureLinkEmail, noEmail)).toBe('estimateSignature.reasons.noEmail')
    expect(find(ids.estimateSignatureLinkHandout).isEnabled(noEmail)).toBe(true)
  })

  it('shows the links-off reason after a request failed with disabled external links', () => {
    const off = record({ request: request({ status: 'FAILED', lastErrorType: 'EXTERNAL_LINKS_DISABLED' }) })
    expect(reason(ids.estimateSignatureLinkEmail, off)).toBe('estimateSignature.reasons.linksOff')
  })

  it('offers refresh, withdraw and show link while a link request is open', () => {
    const open = record({ request: request({ channel: 'LINK_HANDOUT' }) })
    for (const id of [ids.estimateSignatureRefresh, ids.estimateSignatureWithdraw, ids.estimateSignatureShowLink]) {
      expect(find(id).isEnabled(open)).toBe(true)
    }
    expect(find(ids.estimateSignatureTablet).isEnabled(open)).toBe(false)
    expect(find(ids.estimateSignatureRemind).whenUnavailable).toBeTypeOf('function')
  })

  it('limits reminders to one per 24 hours and three in total', () => {
    const open = (overrides: Partial<SignatureRequest>) => record({ request: request(overrides) })
    expect(find(ids.estimateSignatureRemind).isEnabled(open({}))).toBe(true)
    expect(reason(ids.estimateSignatureRemind, open({ remindCount: 3 }))).toBe('estimateSignature.reasons.remindLimit')
    const recent = new Date(NOW - 60 * 60 * 1000).toISOString()
    expect(reason(ids.estimateSignatureRemind, open({ remindCount: 1, lastRemindedAt: recent }))).toBe(
      'estimateSignature.reasons.remindSoon',
    )
  })

  it('gates the signed PDF and the evidence on a signature', () => {
    const signed = record({ request: request({ status: 'SIGNED', hasSignedDocument: true }) })
    expect(find(ids.estimateSignatureSignedPdf).isEnabled(signed)).toBe(true)
    expect(find(ids.estimateSignatureEvidence).isEnabled(signed)).toBe(true)
    const late = record({ request: request({ status: 'CANCELLED', lateSignatureAt: '2026-10-11T08:00:00.000Z' }) })
    expect(find(ids.estimateSignatureEvidence).isEnabled(late)).toBe(true)
    expect(find(ids.estimateSignatureEvidence).isEnabled(record({ request: request() }))).toBe(false)
  })

  it('asks before replacing or withdrawing', () => {
    expect(find(ids.estimateSignatureResend).confirm).toMatchObject({
      title: 'estimateSignature.confirm.resendTitle',
      description: 'estimateSignature.confirm.resendBody',
      confirmLabel: 'estimateSignature.actions.resend',
    })
    expect(find(ids.estimateSignatureWithdraw).confirm).toMatchObject({
      title: 'estimateSignature.confirm.withdrawTitle',
      description: 'estimateSignature.confirm.withdrawBody',
      confirmLabel: 'estimateSignature.actions.withdraw',
    })
    expect(find(ids.estimateSignatureWithdraw).destructive).toBe(true)
  })

  it('is allowed for back office and not for the mechanic role', () => {
    expect(find(ids.estimateSignatureTablet).isAllowed(admin)).toBe(true)
    expect(find(ids.estimateSignatureTablet).isAllowed(accessForRole('TECH'))).toBe(false)
  })

  it('runs the page handler, or opens the order with the action id from the palette', () => {
    const openTablet = vi.fn()
    const navigate = vi.fn()
    const withPage: EstimateSignatureContext = { page: { openTablet }, navigate }
    find(ids.estimateSignatureTablet).run(record(), withPage)
    expect(openTablet).toHaveBeenCalledOnce()
    find(ids.estimateSignatureTablet).run(record(), { navigate })
    expect(navigate).toHaveBeenCalledWith(`/workshop/orders/o1?action=${ids.estimateSignatureTablet}`)
  })
})
