import type { TFunction } from 'i18next'
import { FileCheck, FilePen, FileSignature, Link2, Mail, Printer, QrCode, RefreshCw, Tablet, Undo2 } from 'lucide-react'

import { can, type Access } from '@/access/access'
import type { PrivacyControllerState, PrivacyRequest } from '@/api/customer-privacy-declarations'
import type { SignatureOptions } from '@/api/estimate-signature'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

const OPEN_STATUSES: ReadonlySet<string> = new Set(['PREPARING', 'SENT', 'PARTIALLY_SIGNED'])
const LINK_CHANNELS: ReadonlySet<string> = new Set(['LINK_EMAIL', 'LINK_HANDOUT'])

/** One controller of one customer: its declaration state and what the signing dialog may offer. */
export type CustomerPrivacyRecord = {
  customerId: string
  state: PrivacyControllerState
  options: SignatureOptions | null
  /** The signed request whose PDF "Nachweis-PDF" opens; the newest receipt's request when not set. */
  pdfRequestId?: string
  /** The paper receipt whose scan "Nachweis Papier" opens; the newest paper receipt when not set. */
  paperReceiptId?: string
}

/** What the card does when a registry action runs; without a page handler the action opens the customer page. */
export type CustomerPrivacyContext = {
  page?: {
    openTablet?: () => void
    sendLinkEmail?: () => void
    handOutLink?: () => void
    showLink?: () => void
    refresh?: () => void
    withdraw?: () => void
    openSignedPdf?: (requestId: string) => void
    printTemplate?: () => void
    openPaper?: () => void
    openPaperProof?: (receiptId: string) => void
  }
  navigate: (href: string) => void
}

export const isOpenPrivacyRequest = (request: PrivacyRequest | undefined): request is PrivacyRequest =>
  request !== undefined && OPEN_STATUSES.has(request.status)

/** The open request of the controller; at most one exists, requests are listed newest first. */
export const openPrivacyRequest = (state: PrivacyControllerState): PrivacyRequest | undefined =>
  state.requests.find((request) => isOpenPrivacyRequest(request))

const canRequest = (access: Access | null | undefined) => can(access, 'customer.privacy.signature.request')
const canRead = (access: Access | null | undefined) => can(access, 'customer.consent.read')

/** Why a new signature request cannot be created now; `undefined` when it can. */
function createBlockedReason(record: CustomerPrivacyRecord, t: TFunction<'customers'>): string | undefined {
  if (!record.state.currentVersion) return t('privacy.reasons.noTemplate')
  if (record.options?.connection === 'NONE') return t('privacy.reasons.noConnection')
  if (record.options?.connection === 'PAUSED') return t('privacy.reasons.paused')
  return undefined
}

function tabletReason(record: CustomerPrivacyRecord, t: TFunction<'customers'>): string | undefined {
  const blocked = createBlockedReason(record, t)
  if (blocked) return blocked
  return (record.options?.tablets ?? []).every((tablet) => !tablet.active) ? t('privacy.reasons.noTablet') : undefined
}

function emailReason(record: CustomerPrivacyRecord, t: TFunction<'customers'>): string | undefined {
  const blocked = createBlockedReason(record, t)
  if (blocked) return blocked
  return record.options?.customerHasEmail === false ? t('privacy.reasons.noEmail') : undefined
}

const noOpenRequest = (record: CustomerPrivacyRecord) => openPrivacyRequest(record.state) === undefined
const hasOpenRequest = (record: CustomerPrivacyRecord) => !noOpenRequest(record)
const hasOpenLink = (record: CustomerPrivacyRecord) => {
  const request = openPrivacyRequest(record.state)
  return request !== undefined && LINK_CHANNELS.has(request.channel)
}
const signedRequestId = (record: CustomerPrivacyRecord) =>
  record.pdfRequestId ?? record.state.receipts.find((receipt) => receipt.signatureRequestId)?.signatureRequestId

const paperReceiptId = (record: CustomerPrivacyRecord) =>
  record.paperReceiptId ?? record.state.receipts.find((receipt) => receipt.source === 'PAPER')?.id

/** Without a card on screen (Strg+K) the action opens the consent tab, whose card answers `?action=<id>`. */
const privacyActionHref = (customerId: string, actionId: string) => `/customers/${customerId}?tab=consent&action=${actionId}`

const visibleWhen = (applicable: (record: CustomerPrivacyRecord) => boolean) => (record: CustomerPrivacyRecord) =>
  applicable(record) ? ('disable' as const) : ('hide' as const)

function runPage(
  id: string,
  pick: (page: NonNullable<CustomerPrivacyContext['page']>) => (() => void) | undefined,
) {
  return (record: CustomerPrivacyRecord, context: CustomerPrivacyContext) => {
    const run = context.page ? pick(context.page) : undefined
    if (run) run()
    else context.navigate(privacyActionHref(record.customerId, id))
  }
}

/**
 * The autosign actions of the privacy declaration card (AUT-2736). All are registered, so they also appear in Strg+K.
 * A permitted but unavailable action stays visible and disabled with `unavailableReason`, shown under the button.
 */
export function createCustomerPrivacyActions(t: TFunction<'customers'>): EntityActionDefinition<CustomerPrivacyRecord, CustomerPrivacyContext>[] {
  const searchKeywords = 'DSGVO Datenschutzerklärung Datenschutz autosign Unterschrift Einwilligung'
  return [
    {
      id: ids.customerPrivacyTablet,
      kind: 'dialog',
      label: t('privacy.actions.tablet'),
      searchKeywords,
      icon: Tablet,
      isAllowed: canRequest,
      isEnabled: (record) => noOpenRequest(record) && tabletReason(record, t) === undefined,
      whenUnavailable: visibleWhen(noOpenRequest),
      unavailableReason: (record) => tabletReason(record, t),
      run: runPage(ids.customerPrivacyTablet, (page) => page.openTablet),
    },
    {
      id: ids.customerPrivacyLinkEmail,
      kind: 'run',
      label: t('privacy.actions.linkEmail'),
      searchKeywords,
      icon: Mail,
      isAllowed: canRequest,
      isEnabled: (record) => noOpenRequest(record) && emailReason(record, t) === undefined,
      whenUnavailable: visibleWhen(noOpenRequest),
      unavailableReason: (record) => emailReason(record, t),
      run: runPage(ids.customerPrivacyLinkEmail, (page) => page.sendLinkEmail),
    },
    {
      id: ids.customerPrivacyLinkHandout,
      kind: 'run',
      label: t('privacy.actions.handout'),
      searchKeywords,
      icon: QrCode,
      isAllowed: canRequest,
      isEnabled: (record) => noOpenRequest(record) && createBlockedReason(record, t) === undefined,
      whenUnavailable: visibleWhen(noOpenRequest),
      unavailableReason: (record) => createBlockedReason(record, t),
      run: runPage(ids.customerPrivacyLinkHandout, (page) => page.handOutLink),
    },
    {
      id: ids.customerPrivacyShowLink,
      kind: 'dialog',
      label: t('privacy.actions.showLink'),
      searchKeywords,
      icon: Link2,
      isAllowed: canRequest,
      isEnabled: (record) => hasOpenLink(record) && openPrivacyRequest(record.state)?.status !== 'PREPARING',
      whenUnavailable: visibleWhen(hasOpenLink),
      unavailableReason: (record) => (openPrivacyRequest(record.state)?.status === 'PREPARING' ? t('privacy.reasons.linkPreparing') : undefined),
      run: runPage(ids.customerPrivacyShowLink, (page) => page.showLink),
    },
    {
      id: ids.customerPrivacyRefresh,
      kind: 'run',
      label: t('privacy.actions.refresh'),
      searchKeywords,
      icon: RefreshCw,
      isAllowed: canRequest,
      isEnabled: hasOpenRequest,
      whenUnavailable: visibleWhen(hasOpenRequest),
      run: runPage(ids.customerPrivacyRefresh, (page) => page.refresh),
    },
    {
      id: ids.customerPrivacyWithdraw,
      kind: 'run',
      label: t('privacy.actions.withdraw'),
      searchKeywords,
      icon: Undo2,
      destructive: true,
      isAllowed: canRequest,
      isEnabled: hasOpenRequest,
      whenUnavailable: visibleWhen(hasOpenRequest),
      confirm: {
        title: t('privacy.confirm.withdrawTitle'),
        description: t('privacy.confirm.withdrawBody'),
        confirmLabel: t('privacy.actions.withdraw'),
      },
      run: runPage(ids.customerPrivacyWithdraw, (page) => page.withdraw),
    },
    {
      id: ids.customerPrivacySignedPdf,
      kind: 'run',
      label: t('privacy.actions.signedPdf'),
      searchKeywords,
      icon: FileSignature,
      isAllowed: canRead,
      isEnabled: (record) => signedRequestId(record) !== undefined,
      whenUnavailable: visibleWhen((record) => record.state.receipts.some((receipt) => receipt.signatureRequestId)),
      run: (record, context) => {
        const requestId = signedRequestId(record)
        if (requestId && context.page?.openSignedPdf) context.page.openSignedPdf(requestId)
        else context.navigate(privacyActionHref(record.customerId, ids.customerPrivacySignedPdf))
      },
    },
    ...paperActions(t, searchKeywords),
  ]
}

/** A signature on paper (AUT-2833): none of these needs an autosign connection. */
function paperActions(
  t: TFunction<'customers'>,
  searchKeywords: string,
): EntityActionDefinition<CustomerPrivacyRecord, CustomerPrivacyContext>[] {
  const keywords = `${searchKeywords} Papier`
  return [
    {
      id: ids.customerPrivacyPrintTemplate,
      kind: 'run',
      label: t('privacy.actions.printTemplate'),
      searchKeywords: keywords,
      icon: Printer,
      isAllowed: canRead,
      isEnabled: (record) => record.state.currentVersion !== null,
      whenUnavailable: 'hide',
      unavailableReason: () => t('privacy.reasons.noTemplate'),
      run: runPage(ids.customerPrivacyPrintTemplate, (page) => page.printTemplate),
    },
    {
      id: ids.customerPrivacyPaper,
      kind: 'dialog',
      label: t('privacy.actions.paper'),
      searchKeywords: keywords,
      icon: FilePen,
      isAllowed: (access) => can(access, 'customer.consent.record'),
      isEnabled: (record) => record.state.paperVersions.length > 0,
      whenUnavailable: 'hide',
      unavailableReason: () => t('privacy.reasons.noTemplate'),
      run: runPage(ids.customerPrivacyPaper, (page) => page.openPaper),
    },
    {
      id: ids.customerPrivacyPaperProof,
      kind: 'run',
      label: t('privacy.actions.paperProof'),
      searchKeywords: keywords,
      icon: FileCheck,
      isAllowed: canRead,
      isEnabled: (record) => paperReceiptId(record) !== undefined,
      whenUnavailable: 'hide',
      run: (record, context) => {
        const receiptId = paperReceiptId(record)
        if (receiptId && context.page?.openPaperProof) context.page.openPaperProof(receiptId)
        else context.navigate(privacyActionHref(record.customerId, ids.customerPrivacyPaperProof))
      },
    },
  ]
}
