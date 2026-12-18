import { describe, expect, it } from 'vitest'
import { canRecordPhoneInformed, isReadyEmailDeliveryError, isReadyEmailProblem, readyEmailFix } from './ready-email-actions'

describe('ready email actions (AUT-2028)', () => {
  it('offers the matching fix per blocking reason and resend only where it can succeed', () => {
    expect(readyEmailFix('BLOCKED_EMAIL_NOT_CONFIRMED')).toBe('CONFIRM_EMAIL')
    expect(readyEmailFix('BLOCKED_EMAIL_MISSING')).toBe('ADD_EMAIL')
    expect(readyEmailFix('BLOCKED_EMAIL_INVALID')).toBe('ADD_EMAIL')
    expect(readyEmailFix('BLOCKED_SELLER_INCOMPLETE')).toBe('SELLER_SETTINGS')
    expect(readyEmailFix('FAILED')).toBe('RESEND')
    expect(readyEmailFix('NOT_QUEUED')).toBe('RESEND')
    expect(readyEmailFix('BLOCKED_NO_CUSTOMER')).toBe('NONE')
    expect(readyEmailFix('BLOCKED_VEHICLE_INCOMPLETE')).toBe('NONE')
    expect(readyEmailFix('SENT')).toBe('NONE')
  })

  it('allows the phone fallback unless the email is queued or sent', () => {
    expect(canRecordPhoneInformed('BLOCKED_EMAIL_NOT_CONFIRMED')).toBe(true)
    expect(canRecordPhoneInformed('FAILED')).toBe(true)
    expect(canRecordPhoneInformed('SUPPRESSED')).toBe(true)
    expect(canRecordPhoneInformed('BLOCKED_NO_CUSTOMER')).toBe(false)
    expect(isReadyEmailProblem('BLOCKED_NO_CUSTOMER')).toBe(true)
    expect(canRecordPhoneInformed('QUEUED')).toBe(false)
    expect(canRecordPhoneInformed('SENT')).toBe(false)
    expect(isReadyEmailProblem('SUPPRESSED')).toBe(false)
    expect(isReadyEmailProblem('FAILED')).toBe(true)
  })

  it('AUT-2635: only a failed delivery is an error, missing contact data is not', () => {
    expect(isReadyEmailDeliveryError('FAILED')).toBe(true)
    for (const code of ['BLOCKED_NO_CUSTOMER', 'BLOCKED_EMAIL_MISSING', 'BLOCKED_EMAIL_NOT_CONFIRMED', 'BLOCKED_EMAIL_INVALID', 'NOT_QUEUED', 'SENT'] as const) {
      expect(isReadyEmailDeliveryError(code)).toBe(false)
    }
  })
})
