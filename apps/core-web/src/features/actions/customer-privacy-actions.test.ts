import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { PrivacyControllerState, PrivacyRequest } from '@/api/customer-privacy-declarations'
import type { SignatureOptions } from '@/api/estimate-signature'
import { createCustomerPrivacyActions, lastUnsuccessfulPrivacyRequest, type CustomerPrivacyRecord } from './customer-privacy-actions'
import { ENTITY_ACTION_IDS as ids } from './entity-action'

const t = ((key: string) => key) as unknown as TFunction<'customers'>
const actions = createCustomerPrivacyActions(t)
const find = (id: string) => {
  const action = actions.find((candidate) => candidate.id === id)
  if (!action) throw new Error(`missing ${id}`)
  return action
}

const READY: SignatureOptions = {
  connection: 'READY',
  tablets: [{ id: 'tab-1', name: 'Empfang', active: true, type: 'CLIENT' as const }],
  tabletsUnavailable: false,
  defaultClientId: 'tab-1',
  customerHasEmail: true,
}

const REQUEST: PrivacyRequest = {
  id: 'req-1',
  status: 'SENT',
  channel: 'TABLET',
  templateVersionId: 'v1',
  createdAt: '2026-12-01T10:00:00.000Z',
  sentAt: '2026-12-01T10:01:00.000Z',
  signedAt: null,
  cancelReason: null,
  errorType: null,
  integrityAlert: false,
}

function record(overrides: Partial<PrivacyControllerState> = {}, options: SignatureOptions | null = READY): CustomerPrivacyRecord {
  return {
    customerId: 'cust-1',
    options,
    state: {
      controllerLegalEntityId: 'le-1',
      controllerName: 'Autohaus Nord GmbH',
      customerType: 'PRIVATE',
      currentVersion: { templateVersionId: 'v1', versionNumber: 1, noticeTextVersion: '2026-12-v1' },
      paperVersions: [],
      newVersionOpen: false,
      receipts: [],
      requests: [],
      ...overrides,
    },
  }
}

describe('customer privacy declaration actions (AUT-2736)', () => {
  it('WHEN no published template exists for the customer type THEN every signing action is disabled with that reason', () => {
    const noTemplate = record({ currentVersion: null })

    for (const id of [ids.customerPrivacyTablet, ids.customerPrivacyLinkEmail, ids.customerPrivacyLinkHandout]) {
      expect(find(id).isEnabled(noTemplate)).toBe(false)
      expect(find(id).unavailableReason?.(noTemplate)).toBe('privacy.reasons.noTemplate.PRIVATE')
    }
  })

  it('WHEN autosign is missing or paused THEN the reason names the connection, and a ready connection enables all three', () => {
    expect(find(ids.customerPrivacyTablet).unavailableReason?.(record({}, { ...READY, connection: 'NONE' }))).toBe('privacy.reasons.noConnection')
    expect(find(ids.customerPrivacyTablet).unavailableReason?.(record({}, { ...READY, connection: 'PAUSED' }))).toBe('privacy.reasons.paused')
    for (const id of [ids.customerPrivacyTablet, ids.customerPrivacyLinkEmail, ids.customerPrivacyLinkHandout]) {
      expect(find(id).isEnabled(record())).toBe(true)
    }
  })

  it('WHEN the customer has no email or no tablet is active THEN only that action is disabled, with its own reason', () => {
    const noEmail = record({}, { ...READY, customerHasEmail: false })
    const noTablet = record({}, { ...READY, tablets: [{ id: 'tab-1', name: 'Empfang', active: false, type: 'CLIENT' as const }] })

    expect(find(ids.customerPrivacyLinkEmail).unavailableReason?.(noEmail)).toBe('privacy.reasons.noEmail')
    expect(find(ids.customerPrivacyLinkHandout).isEnabled(noEmail)).toBe(true)
    expect(find(ids.customerPrivacyTablet).unavailableReason?.(noTablet)).toBe('privacy.reasons.noTablet')
  })

  it('WHEN a request is open THEN signing is hidden and refresh, withdraw and show-link are offered', () => {
    const open = record({ requests: [{ ...REQUEST, channel: 'LINK_HANDOUT' }] })

    expect(find(ids.customerPrivacyTablet).whenUnavailable).toBeTypeOf('function')
    const hide = find(ids.customerPrivacyTablet).whenUnavailable as (r: CustomerPrivacyRecord) => string
    expect(hide(open)).toBe('hide')
    expect(find(ids.customerPrivacyRefresh).isEnabled(open)).toBe(true)
    expect(find(ids.customerPrivacyWithdraw).isEnabled(open)).toBe(true)
    expect(find(ids.customerPrivacyShowLink).isEnabled(open)).toBe(true)
  })

  it('WHEN the open link request is still preparing THEN "Link anzeigen" is disabled with the reason', () => {
    const preparing = record({ requests: [{ ...REQUEST, status: 'PREPARING', channel: 'LINK_HANDOUT' }] })

    expect(find(ids.customerPrivacyShowLink).isEnabled(preparing)).toBe(false)
    expect(find(ids.customerPrivacyShowLink).unavailableReason?.(preparing)).toBe('privacy.reasons.linkPreparing')
  })

  it('WHEN a receipt came from a signature THEN "Nachweis-PDF" is enabled and opens that request', () => {
    const signed = record({
      receipts: [
        {
          id: 'rec-1',
          templateVersionId: 'v1',
          versionNumber: 1,
          noticeTextVersion: '2026-12-v1',
          language: 'de',
          suppliedAt: '2026-12-02T10:00:00.000Z',
          source: 'SIGNATURE',
          recordedByName: null,
          deliveryChannel: 'TABLET',
          signatureRequestId: 'req-9',
          fields: [],
        },
      ],
    })
    const opened: string[] = []

    expect(find(ids.customerPrivacySignedPdf).isEnabled(signed)).toBe(true)
    find(ids.customerPrivacySignedPdf).run(signed, { page: { openSignedPdf: (id) => opened.push(id) }, navigate: () => {} })
    expect(opened).toEqual(['req-9'])
    expect(find(ids.customerPrivacySignedPdf).isEnabled(record())).toBe(false)
  })

  it('WHEN autosign is paused THEN recording a paper signature and printing stay available (AUT-2833)', () => {
    const paused = record({ paperVersions: [{ templateVersionId: 'v1', noticeTextVersion: '2026-12-v1', consents: [] }] }, { ...READY, connection: 'PAUSED' })

    expect(find(ids.customerPrivacyPaper).isEnabled(paused)).toBe(true)
    expect(find(ids.customerPrivacyPrintTemplate).isEnabled(paused)).toBe(true)
    expect(find(ids.customerPrivacyPaper).isEnabled(record({ currentVersion: null }))).toBe(false)
  })

  it('WHEN a role may not record consents THEN "Papierunterschrift erfassen" is not offered', () => {
    expect(find(ids.customerPrivacyPaper).isAllowed(accessForRole('SALES'))).toBe(true)
    expect(find(ids.customerPrivacyPaper).isAllowed(accessForRole('TECH'))).toBe(false)
  })

  it('WHEN a receipt is on paper THEN "Nachweis Papier" opens its scan', () => {
    const paper = record({
      receipts: [
        {
          id: 'rec-paper',
          templateVersionId: 'v1',
          versionNumber: 1,
          noticeTextVersion: '2026-12-v1',
          language: 'de',
          suppliedAt: '2026-12-02T12:00:00.000Z',
          source: 'PAPER',
          recordedByName: 'Sabine Berger',
          deliveryChannel: null,
          signatureRequestId: null,
          fields: [],
        },
      ],
    })
    const opened: string[] = []

    find(ids.customerPrivacyPaperProof).run(paper, { page: { openPaperProof: (id) => opened.push(id) }, navigate: () => {} })

    expect(opened).toEqual(['rec-paper'])
    expect(find(ids.customerPrivacyPaperProof).isEnabled(record())).toBe(false)
  })

  it('WHEN a card is not on screen THEN an action opens the consent tab of the customer', () => {
    const visited: string[] = []

    find(ids.customerPrivacyTablet).run(record(), { navigate: (href) => visited.push(href) })

    expect(visited).toEqual([`/customers/cust-1?tab=consent&action=${ids.customerPrivacyTablet}`])
  })

  it('WHEN the role may not request signatures THEN the signing actions are not allowed, and the proof needs the read permission only', () => {
    expect(find(ids.customerPrivacyTablet).isAllowed(accessForRole('TECH'))).toBe(false)
    expect(find(ids.customerPrivacyTablet).isAllowed(accessForRole('SALES'))).toBe(true)
    expect(find(ids.customerPrivacySignedPdf).isAllowed(accessForRole('TECH'))).toBe(false)
  })
})

describe('resend of an unsuccessful request (AUT-2829)', () => {
  const resend = find(ids.customerPrivacyResend)
  const attempt = (overrides: Partial<PrivacyRequest>, options: SignatureOptions | null = READY) =>
    record({ requests: [{ ...REQUEST, status: 'FAILED', ...overrides }] }, options)

  it('WHEN the last request failed, expired or was cancelled THEN "Neu senden" repeats its channel', () => {
    const page = { openTablet: vi.fn(), sendLinkEmail: vi.fn(), handOutLink: vi.fn() }
    const context = { page, navigate: vi.fn() }
    for (const [status, channel] of [['FAILED', 'TABLET'], ['EXPIRED', 'LINK_EMAIL'], ['CANCELLED', 'LINK_HANDOUT']] as const) {
      const target = attempt({ status, channel })
      expect(resend.isEnabled(target)).toBe(true)
      resend.run(target, context)
    }

    expect(page.openTablet).toHaveBeenCalledOnce()
    expect(page.sendLinkEmail).toHaveBeenCalledOnce()
    expect(page.handOutLink).toHaveBeenCalledOnce()
  })

  it('WHEN the channel is not available THEN it is disabled with that reason', () => {
    const noEmail = attempt({ channel: 'LINK_EMAIL' }, { ...READY, customerHasEmail: false })

    expect(resend.isEnabled(noEmail)).toBe(false)
    expect(resend.unavailableReason?.(noEmail)).toBe('privacy.reasons.noEmail')
  })

  it('WHEN there is no unsuccessful request, or a later signature, THEN it is hidden', () => {
    const later = {
      id: 'rec-1', templateVersionId: 'v1', versionNumber: 1, noticeTextVersion: 'v1', language: 'de',
      suppliedAt: '2026-12-02T10:00:00.000Z', deliveryChannel: 'TABLET' as const, signatureRequestId: 'req-9', fields: [], source: 'SIGNATURE' as const, recordedByName: null,
    }
    for (const target of [record(), record({ requests: [REQUEST] }), record({ requests: [{ ...REQUEST, status: 'FAILED' }], receipts: [later] })]) {
      expect(typeof resend.whenUnavailable === 'function' && resend.whenUnavailable(target)).toBe('hide')
    }
  })

  it('WHEN the customer signed on paper on the day of the attempt or later THEN it is hidden, not for an earlier day', () => {
    const paper = (suppliedAt: string) => ({
      id: 'rec-2', templateVersionId: 'v1', versionNumber: 1, noticeTextVersion: 'v1', language: 'de', suppliedAt,
      source: 'PAPER' as const, deliveryChannel: null, signatureRequestId: null, recordedByName: 'Demo', fields: [],
    })
    const failed = { ...REQUEST, status: 'FAILED' as const, createdAt: '2026-12-02T15:00:00.000Z' }
    const shown = (suppliedAt: string) => resend.isEnabled(record({ requests: [failed], receipts: [paper(suppliedAt)] }))

    expect(shown('2026-12-02T12:00:00.000Z')).toBe(false)
    expect(shown('2026-12-03T12:00:00.000Z')).toBe(false)
    expect(shown('2026-12-01T12:00:00.000Z')).toBe(true)
  })

  it('WHEN a paper signature of an earlier day replaced the open request THEN there is no hint and no "Neu senden"', () => {
    const paper = {
      id: 'rec-3', templateVersionId: 'v1', versionNumber: 1, noticeTextVersion: 'v1', language: 'de',
      suppliedAt: '2026-12-01T12:00:00.000Z', source: 'PAPER' as const, deliveryChannel: null, signatureRequestId: null,
      recordedByName: 'Demo', fields: [],
    }
    const replaced = record({
      requests: [{ ...REQUEST, status: 'CANCELLED', cancelReason: 'REPLACED', createdAt: '2026-12-02T15:00:00.000Z' }],
      receipts: [paper],
    })

    expect(lastUnsuccessfulPrivacyRequest(replaced.state)).toBeUndefined()
    expect(resend.isEnabled(replaced)).toBe(false)
    expect(typeof resend.whenUnavailable === 'function' && resend.whenUnavailable(replaced)).toBe('hide')
  })

  it('WHEN the role may only read THEN "Neu senden" is not allowed', () => {
    expect(resend.isAllowed(accessForRole('TECH'))).toBe(false)
    expect(resend.isAllowed(accessForRole('ADMIN'))).toBe(true)
  })
})
