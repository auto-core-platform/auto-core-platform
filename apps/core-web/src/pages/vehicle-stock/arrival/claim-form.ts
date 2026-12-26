import type { TransportClaim, UpdateTransportClaimInput } from '@/api/vehicle-arrival'

export type ClaimForm = {
  vendorId: string
  days: string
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
    reportedOn: claim.reported_on?.slice(0, 10) ?? '',
    number: claim.claim_number ?? '',
    expected: claim.expected_amount ?? '',
    followUp: claim.follow_up_on?.slice(0, 10) ?? '',
    closed: claim.status === 'CLOSED',
  }
}

/** Accepts a comma or a point as the decimal mark; null for anything else. */
export function parseAmount(value: string): number | null {
  const normalized = value.trim().replace(',', '.')
  return /^\d{1,7}(\.\d{1,2})?$/.test(normalized) ? Number(normalized) : null
}

/**
 * Only what was changed goes out for the follow-up date and the carrier days: an unchanged date must not override the
 * one that new carrier days calculate.
 */
export function buildClaimUpdate(claim: TransportClaim, form: ClaimForm): UpdateTransportClaimInput {
  const before = claimFormOf(claim)
  const days = /^\d{1,3}$/.test(form.days.trim()) ? Number(form.days) : undefined
  return {
    vendor_id: form.vendorId || null,
    reported_on: form.reportedOn || null,
    claim_number: form.number.trim() || null,
    expected_amount: parseAmount(form.expected),
    ...(form.followUp !== before.followUp ? { follow_up_on: form.followUp || null } : {}),
    ...(days !== undefined && form.days !== before.days ? { carrier_follow_up_days: days } : {}),
    status: form.closed ? 'CLOSED' : 'OPEN',
  }
}
