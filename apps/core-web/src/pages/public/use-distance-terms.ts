import { useState } from 'react'
import type { PublicDistanceContractTerms } from '@/api/public-estimate-approvals'

/**
 * The voluntary early-start box of a remote order (AUT-4239). The tick belongs to the texts it was set under, so
 * changed texts show an unticked box.
 */
export function useDistanceTerms(terms: PublicDistanceContractTerms | null | undefined) {
  const [tickedFor, setTickedFor] = useState<string | null>(null)
  const earlyStart = Boolean(terms) && tickedFor === terms?.text_sha256
  return {
    earlyStart,
    setEarlyStart: (checked: boolean) => setTickedFor(checked ? (terms?.text_sha256 ?? null) : null),
    /** What the order sends along; empty without a distance contract. */
    body: terms
      ? {
          withdrawal_text_sha256: terms.text_sha256,
          early_start_requested: earlyStart,
        }
      : {},
  }
}
