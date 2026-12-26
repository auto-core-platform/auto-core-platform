import type { TransportClaim, UpdateTransportClaimInput } from '@/api/vehicle-arrival'

export type ClaimForm = {
  vendorId: string
  days: string
  /** Stored days of the selected carrier; only another value is sent. */
  carrierDays: string
  reportedOn: string
  number: string
  expected: string
  followUp: string
  closed: boolean
}

export function claimFormOf(claim: TransportClaim): ClaimForm {
  return {
    vendorId: claim.vendor_id ?? '',
    days: claim.vendor?.claim_follow_up_days?.toString() ?? '',
    carrierDays: claim.vendor?.claim_follow_up_days?.toString() ?? '',
    reportedOn: claim.reported_on?.slice(0, 10) ?? '',
    number: claim.claim_number ?? '',
    expected: claim.expected_amount ?? '',
    followUp: claim.follow_up_on?.slice(0, 10) ?? '',
    closed: claim.status === 'CLOSED',
  }
}

/**
 * `1200`, `1200,50`, `1.200,00`, `1,200.00`, each with or without a euro sign; null for anything else.
 * A group of three digits is a thousands group, because an amount has at most two decimals.
 */
export function parseAmount(value: string): number | null {
  const text = value.replace(/[€\s]/g, '')
  let normalized: string
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(text)) normalized = text.replaceAll('.', '').replace(',', '.')
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(text)) normalized = text.replaceAll(',', '')
  else if (/^\d+([.,]\d{1,2})?$/.test(text)) normalized = text.replace(',', '.')
  else return null
  const amount = Number(normalized)
  return amount <= 9_999_999.99 ? amount : null
}

function parseDays(value: string): number | null {
  const text = value.trim()
  return /^\d{1,3}$/.test(text) && Number(text) <= 365 ? Number(text) : null
}

/** Which filled fields cannot be read; an empty field is not an error. */
export function claimFieldErrors(form: Pick<ClaimForm, 'expected' | 'days'>) {
  return {
    expected: form.expected.trim() !== '' && parseAmount(form.expected) === null,
    days: form.days.trim() !== '' && parseDays(form.days) === null,
  }
}

/**
 * Only what was changed goes out for the follow-up date and the carrier days: an unchanged date must not override the
 * one that new carrier days calculate.
 */
export function buildClaimUpdate(claim: TransportClaim, form: ClaimForm): UpdateTransportClaimInput {
  const before = claimFormOf(claim)
  const days = parseDays(form.days)
  return {
    vendor_id: form.vendorId || null,
    reported_on: form.reportedOn || null,
    claim_number: form.number.trim() || null,
    expected_amount: parseAmount(form.expected),
    ...(form.followUp !== before.followUp ? { follow_up_on: form.followUp || null } : {}),
    ...(days !== null && form.days !== form.carrierDays ? { carrier_follow_up_days: days } : {}),
    status: form.closed ? 'CLOSED' : 'OPEN',
  }
}
