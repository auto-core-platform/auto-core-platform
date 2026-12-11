import type { WorkshopReadyEmailNotice } from '@/api/workshop-ready-email'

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
