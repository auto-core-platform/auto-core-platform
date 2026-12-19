import type { TFunction } from 'i18next'
import type { WorkshopReadyEmailNotice } from '@/api/workshop-ready-email'
import { formatDateTime } from '@/lib/format/display'

/** The one fix that unblocks the ready notice for a given notice code (AUT-2028). */
export type ReadyEmailFix = 'CONFIRM_EMAIL' | 'ADD_EMAIL' | 'SELLER_SETTINGS' | 'RESEND' | 'NONE'

const FIX_BY_CODE: Partial<Record<WorkshopReadyEmailNotice['code'], ReadyEmailFix>> = {
  BLOCKED_EMAIL_NOT_CONFIRMED: 'CONFIRM_EMAIL',
  BLOCKED_EMAIL_MISSING: 'ADD_EMAIL',
  BLOCKED_EMAIL_INVALID: 'ADD_EMAIL',
  BLOCKED_SELLER_INCOMPLETE: 'SELLER_SETTINGS',
  NOT_QUEUED: 'RESEND',
  FAILED: 'RESEND',
}

export function readyEmailFix(code: WorkshopReadyEmailNotice['code']): ReadyEmailFix {
  return FIX_BY_CODE[code] ?? 'NONE'
}

const PHONE_FALLBACK_CODES = new Set<WorkshopReadyEmailNotice['code']>([
  'BLOCKED_EMAIL_NOT_CONFIRMED',
  'BLOCKED_EMAIL_MISSING',
  'BLOCKED_EMAIL_INVALID',
  'BLOCKED_VEHICLE_INCOMPLETE',
  'BLOCKED_SELLER_INCOMPLETE',
  'NOT_QUEUED',
  'FAILED',
  'SUPPRESSED',
])

/** The email cannot go out (or did not), so the advisor may record a phone call instead. */
export function canRecordPhoneInformed(code: WorkshopReadyEmailNotice['code']): boolean {
  return PHONE_FALLBACK_CODES.has(code)
}

export function isReadyEmailProblem(code: WorkshopReadyEmailNotice['code']): boolean {
  return code === 'BLOCKED_NO_CUSTOMER' || (PHONE_FALLBACK_CODES.has(code) && code !== 'SUPPRESSED')
}

/** AUT-2635: only a failed delivery is an error; missing or unconfirmed contact data is a task, not a fault. */
export function isReadyEmailDeliveryError(code: WorkshopReadyEmailNotice['code']): boolean {
  return code === 'FAILED'
}

/** Localized one-line state of the ready notice for an advisor. */
export function noticeText(t: TFunction<'workshop'>, code: WorkshopReadyEmailNotice['code']): string {
  switch (code) {
    case 'BLOCKED_NO_CUSTOMER':
      return t('readyEmail.notice.BLOCKED_NO_CUSTOMER')
    case 'BLOCKED_EMAIL_NOT_CONFIRMED':
      return t('readyEmail.notice.BLOCKED_EMAIL_NOT_CONFIRMED')
    case 'BLOCKED_EMAIL_MISSING':
      return t('readyEmail.notice.BLOCKED_EMAIL_MISSING')
    case 'BLOCKED_EMAIL_INVALID':
      return t('readyEmail.notice.BLOCKED_EMAIL_INVALID')
    case 'BLOCKED_VEHICLE_INCOMPLETE':
      return t('readyEmail.notice.BLOCKED_VEHICLE_INCOMPLETE')
    case 'BLOCKED_SELLER_INCOMPLETE':
      return t('readyEmail.notice.BLOCKED_SELLER_INCOMPLETE')
    case 'NOT_QUEUED':
      return t('readyEmail.notice.NOT_QUEUED')
    case 'QUEUED':
      return t('readyEmail.notice.QUEUED')
    case 'SENT':
      return t('readyEmail.notice.SENT')
    case 'FAILED':
      return t('readyEmail.notice.FAILED')
    case 'SUPPRESSED':
      return t('readyEmail.notice.SUPPRESSED')
    default:
      return t('readyEmail.notice.unknown')
  }
}

/** AUT-2509: an advisor recorded a phone call, so the blocked hint is resolved. */
export function isPhoneInformed(notice: Pick<WorkshopReadyEmailNotice, 'phone_informed_at'>): boolean {
  return Boolean(notice.phone_informed_at)
}

/** Notice code that still needs an action; null once the customer was informed by phone. */
export function pendingNoticeCode(notice: WorkshopReadyEmailNotice | null | undefined): WorkshopReadyEmailNotice['code'] | null {
  if (!notice || isPhoneInformed(notice)) return null
  return notice.code
}

/** "Telefonisch informiert, <Zeit>" */
export function phoneInformedText(t: TFunction<'workshop'>, at: string): string {
  return t('readyEmail.phoneInformedAt', { time: formatDateTime(at) })
}
