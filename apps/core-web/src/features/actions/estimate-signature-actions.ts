import type { TFunction } from 'i18next'
import { FileCheck2, FileSignature, Link2, Mail, QrCode, RefreshCw, Replace, Tablet, Undo2, Bell } from 'lucide-react'

import { can, type Access } from '@/access/access'
import type { SignatureOptions, SignatureRequest } from '@/api/estimate-signature'
import type { WorkshopEstimate } from '@/api/workshop-estimates'
import { isWorkshopEstimateOrderOpen } from '@/features/workshop/workshop-estimate-permissions'
import { latestDownloadableEstimateVersion } from './work-order-estimate-actions'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

/** One reminder per 24 h, at most three (the API enforces the same rules). */
const REMIND_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000
const REMIND_MAX = 3

const OPEN_STATUSES: ReadonlySet<string> = new Set(['PREPARING', 'SENT', 'PARTIALLY_SIGNED'])
const LINK_CHANNELS: ReadonlySet<string> = new Set(['LINK_EMAIL', 'LINK_HANDOUT'])

/** The last sent version of the order, its newest request and what the dialog may offer for it. */
export type EstimateSignatureRecord = {
  orderId: string
  /** The last sent version; null while the estimate is still a draft. */
  version: { id: string; version: number; status: string; pdfReady: boolean } | null
  /** Newest request of that version, or null. */
  request: SignatureRequest | null
  options: SignatureOptions | null
  /** AUT-3885: no signing link for a customer who was never in the shop. */
  remoteLinkBlocked?: boolean
  /** The order accepts changes (open, not locked). */
  orderOpen: boolean
}

/** What the section does when a registry action runs; without a page handler the action opens the order page. */
export type EstimateSignatureContext = {
  page?: {
    openTablet?: () => void
    sendLinkEmail?: () => void
    handOutLink?: () => void
    showLink?: () => void
    remind?: () => void
    resend?: () => void
    withdraw?: () => void
    refresh?: () => void
    openSignedPdf?: () => void
    openEvidence?: () => void
  }
  navigate: (href: string) => void
}

/** The record of the signature actions for one order: its last sent version, that version's newest request and options. */
export function buildEstimateSignatureRecord(input: {
  orderId: string
  orderStatus: string
  isLocked: boolean
  estimate: WorkshopEstimate | null
  request: SignatureRequest | null
  options: SignatureOptions | null
}): EstimateSignatureRecord {
  const version = latestDownloadableEstimateVersion(input.estimate)
  return {
    orderId: input.orderId,
    version: version
      ? { id: version.id, version: version.version, status: version.status, pdfReady: version.pdf_generated_at !== null }
      : null,
    request: input.request,
    options: input.options,
    remoteLinkBlocked: input.estimate?.remote_link_blocked === true,
    orderOpen: !input.isLocked && isWorkshopEstimateOrderOpen(input.orderStatus),
  }
}

export const isOpenSignatureRequest = (request: SignatureRequest | null): request is SignatureRequest =>
  request !== null && OPEN_STATUSES.has(request.status)

const canRequest = (access: Access | null | undefined) => can(access, 'workshop.estimate.signature.request')

function isSent(record: EstimateSignatureRecord): boolean {
  return record.version?.status === 'SENT' && record.orderOpen
}

/** Why a new request cannot be created now; `undefined` when it can. Shared by tablet and both link channels. */
function createBlockedReason(record: EstimateSignatureRecord, t: TFunction<'workshop'>): string | undefined {
  const { options, version } = record
  if (options?.connection === 'NONE') return t('estimateSignature.reasons.noConnection')
  if (options?.connection === 'PAUSED') return t('estimateSignature.reasons.paused')
  if (isOpenSignatureRequest(record.request)) return t('estimateSignature.reasons.requestOpen')
  if (version && !version.pdfReady) return t('estimateSignature.reasons.pdfPending')
  return undefined
}

function tabletReason(record: EstimateSignatureRecord, t: TFunction<'workshop'>): string | undefined {
  const blocked = createBlockedReason(record, t)
  if (blocked) return blocked
  const tablets = record.options?.tablets ?? []
  if (tablets.every((tablet) => !tablet.active)) return t('estimateSignature.reasons.noTablet')
  return undefined
}

function linksDisabled(record: EstimateSignatureRecord): boolean {
  return record.request?.lastErrorType === 'EXTERNAL_LINKS_DISABLED'
}

function linkReason(record: EstimateSignatureRecord, t: TFunction<'workshop'>): string | undefined {
  if (record.remoteLinkBlocked) return t('estimateSignature.reasons.remoteOnly')
  return createBlockedReason(record, t) ?? (linksDisabled(record) ? t('estimateSignature.reasons.linksOff') : undefined)
}

function emailReason(record: EstimateSignatureRecord, t: TFunction<'workshop'>): string | undefined {
  const blocked = linkReason(record, t)
  if (blocked) return blocked
  return record.options?.customerHasEmail === false ? t('estimateSignature.reasons.noEmail') : undefined
}

function showLinkReason(record: EstimateSignatureRecord, t: TFunction<'workshop'>): string | undefined {
  const request = record.request
  if (request?.status === 'PREPARING') return t('estimateSignature.reasons.linkPreparing')
  return undefined
}

function remindReason(record: EstimateSignatureRecord, t: TFunction<'workshop'>, now: number): string | undefined {
  const request = record.request
  if (!request) return undefined
  if (request.remindCount >= REMIND_MAX) return t('estimateSignature.reasons.remindLimit')
  const last = request.lastRemindedAt ? Date.parse(request.lastRemindedAt) : null
  if (last !== null && now - last < REMIND_MIN_INTERVAL_MS) return t('estimateSignature.reasons.remindSoon')
  if (request.status === 'PREPARING') return t('estimateSignature.reasons.linkPreparing')
  return undefined
}

function visibleWhen(applicable: (record: EstimateSignatureRecord) => boolean) {
  return (record: EstimateSignatureRecord) => (applicable(record) ? ('disable' as const) : ('hide' as const))
}

function runPage(
  id: string,
  pick: (page: NonNullable<EstimateSignatureContext['page']>) => (() => void) | undefined,
  orderPath: (orderId: string) => string,
) {
  return (record: EstimateSignatureRecord, context: EstimateSignatureContext) => {
    const run = context.page ? pick(context.page) : undefined
    if (run) run()
    else context.navigate(`${orderPath(record.orderId)}?action=${id}`)
  }
}

/** Signed in time, or signed after ACP had cancelled the request (the evidence is stored either way). */
const hasSignature = (record: EstimateSignatureRecord) =>
  record.request?.status === 'SIGNED' || record.request?.lateSignatureAt != null

const noRequestYet = (record: EstimateSignatureRecord) => isSent(record) && !isOpenSignatureRequest(record.request)
const hasOpenRequest = (record: EstimateSignatureRecord) => isOpenSignatureRequest(record.request) && record.orderOpen
const isOpenLink = (record: EstimateSignatureRecord) =>
  hasOpenRequest(record) && record.request !== null && LINK_CHANNELS.has(record.request.channel)

/**
 * The autosign actions of the KVA card (AUT-2735). All are registered, so they also appear in Strg+K. A permitted but
 * unavailable action stays visible and disabled with `unavailableReason`, which the card shows under the button.
 */
export function createEstimateSignatureActions(
  t: TFunction<'workshop'>,
  orderPath: (orderId: string) => string,
  now: () => number = Date.now,
): EntityActionDefinition<EstimateSignatureRecord, EstimateSignatureContext>[] {
  const searchKeywords = 'autosign KVA Unterschrift Signatur Kostenvoranschlag'
  return [
    {
      id: ids.estimateSignatureTablet,
      kind: 'dialog',
      label: t('estimateSignature.actions.tablet'),
      searchKeywords,
      icon: Tablet,
      isAllowed: canRequest,
      isEnabled: (record) => noRequestYet(record) && tabletReason(record, t) === undefined,
      whenUnavailable: visibleWhen(noRequestYet),
      unavailableReason: (record) => tabletReason(record, t),
      run: runPage(ids.estimateSignatureTablet, (page) => page.openTablet, orderPath),
    },
    {
      id: ids.estimateSignatureLinkEmail,
      kind: 'run',
      label: t('estimateSignature.actions.linkEmail'),
      searchKeywords,
      icon: Mail,
      isAllowed: canRequest,
      isEnabled: (record) => noRequestYet(record) && emailReason(record, t) === undefined,
      whenUnavailable: visibleWhen(noRequestYet),
      unavailableReason: (record) => emailReason(record, t),
      run: runPage(ids.estimateSignatureLinkEmail, (page) => page.sendLinkEmail, orderPath),
    },
    {
      id: ids.estimateSignatureLinkHandout,
      kind: 'run',
      label: t('estimateSignature.actions.handout'),
      searchKeywords,
      icon: QrCode,
      isAllowed: canRequest,
      isEnabled: (record) => noRequestYet(record) && linkReason(record, t) === undefined,
      whenUnavailable: visibleWhen(noRequestYet),
      unavailableReason: (record) => linkReason(record, t),
      run: runPage(ids.estimateSignatureLinkHandout, (page) => page.handOutLink, orderPath),
    },
    {
      id: ids.estimateSignatureShowLink,
      kind: 'dialog',
      label: t('estimateSignature.actions.showLink'),
      searchKeywords,
      icon: Link2,
      isAllowed: canRequest,
      isEnabled: (record) => isOpenLink(record) && showLinkReason(record, t) === undefined,
      whenUnavailable: visibleWhen(isOpenLink),
      unavailableReason: (record) => showLinkReason(record, t),
      run: runPage(ids.estimateSignatureShowLink, (page) => page.showLink, orderPath),
    },
    {
      id: ids.estimateSignatureRemind,
      kind: 'run',
      label: t('estimateSignature.actions.remind'),
      searchKeywords,
      icon: Bell,
      isAllowed: canRequest,
      isEnabled: (record) =>
        isOpenLink(record) && record.request?.channel === 'LINK_EMAIL' && remindReason(record, t, now()) === undefined,
      whenUnavailable: visibleWhen((record) => isOpenLink(record) && record.request?.channel === 'LINK_EMAIL'),
      unavailableReason: (record) => remindReason(record, t, now()),
      run: runPage(ids.estimateSignatureRemind, (page) => page.remind, orderPath),
    },
    {
      id: ids.estimateSignatureResend,
      kind: 'run',
      label: t('estimateSignature.actions.resend'),
      searchKeywords,
      icon: Replace,
      isAllowed: canRequest,
      isEnabled: (record) => isSent(record) && record.request !== null && record.request.status !== 'SIGNED',
      whenUnavailable: visibleWhen((record) => isSent(record) && record.request !== null && record.request.status !== 'SIGNED'),
      confirm: {
        title: t('estimateSignature.confirm.resendTitle'),
        description: t('estimateSignature.confirm.resendBody'),
        confirmLabel: t('estimateSignature.actions.resend'),
      },
      run: runPage(ids.estimateSignatureResend, (page) => page.resend, orderPath),
    },
    {
      id: ids.estimateSignatureWithdraw,
      kind: 'run',
      label: t('estimateSignature.actions.withdraw'),
      searchKeywords,
      icon: Undo2,
      destructive: true,
      isAllowed: canRequest,
      isEnabled: hasOpenRequest,
      whenUnavailable: visibleWhen(hasOpenRequest),
      confirm: {
        title: t('estimateSignature.confirm.withdrawTitle'),
        description: t('estimateSignature.confirm.withdrawBody'),
        confirmLabel: t('estimateSignature.actions.withdraw'),
      },
      run: runPage(ids.estimateSignatureWithdraw, (page) => page.withdraw, orderPath),
    },
    {
      id: ids.estimateSignatureRefresh,
      kind: 'run',
      label: t('estimateSignature.actions.refresh'),
      searchKeywords,
      icon: RefreshCw,
      isAllowed: canRequest,
      isEnabled: hasOpenRequest,
      whenUnavailable: visibleWhen(hasOpenRequest),
      run: runPage(ids.estimateSignatureRefresh, (page) => page.refresh, orderPath),
    },
    {
      id: ids.estimateSignatureSignedPdf,
      kind: 'run',
      label: t('estimateSignature.actions.signedPdf'),
      searchKeywords,
      icon: FileSignature,
      isAllowed: canRequest,
      isEnabled: (record) => record.request?.hasSignedDocument === true,
      whenUnavailable: visibleWhen(hasSignature),
      run: runPage(ids.estimateSignatureSignedPdf, (page) => page.openSignedPdf, orderPath),
    },
    {
      id: ids.estimateSignatureEvidence,
      kind: 'dialog',
      label: t('estimateSignature.actions.evidence'),
      searchKeywords,
      icon: FileCheck2,
      isAllowed: canRequest,
      isEnabled: hasSignature,
      whenUnavailable: visibleWhen(hasSignature),
      run: runPage(ids.estimateSignatureEvidence, (page) => page.openEvidence, orderPath),
    },
  ]
}
