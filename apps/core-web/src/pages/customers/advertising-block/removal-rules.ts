import type { BlockFlag } from '@/api/customer-advertising-block'

/** Why the removal cannot be confirmed yet; same rules as the API (advertising: reason or consent, objection: both). */
export function removalMissingKey(flag: BlockFlag, reason: string, consentId: string | null) {
  const hasReason = reason.trim().length > 0
  if (flag === 'mail_stop') {
    return hasReason || consentId ? null : ('advertisingBlock.missingEither' as const)
  }
  if (!consentId) return 'advertisingBlock.missingConsent' as const
  return hasReason ? null : ('advertisingBlock.missingReason' as const)
}
