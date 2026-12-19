import { MARKETING_PURPOSES } from './customer-consent-parts'

export type RevokeTarget = { key: string; purpose: string; channel: string }

type PreferenceRow = { channel: string; purpose: string; effective_status: string | null }

/** Marketing consents that are currently GRANTED, one per purpose and channel (E-Mail, SMS, Telefon). */
export function grantedRevokeTargets(rows: readonly PreferenceRow[] | undefined): RevokeTarget[] {
  return (rows ?? [])
    .filter((row) => row.effective_status === 'GRANTED' && MARKETING_PURPOSES.has(row.purpose))
    .map((row) => ({ key: `${row.purpose}|${row.channel}`, purpose: row.purpose, channel: row.channel }))
}

/** Default is "all granted": the user only removes entries from the revocation. */
export function selectedRevokeTargets(targets: readonly RevokeTarget[], deselected: ReadonlySet<string>): RevokeTarget[] {
  return targets.filter((target) => !deselected.has(target.key))
}

export function toggleDeselected(deselected: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(deselected)
  if (!next.delete(key)) next.add(key)
  return next
}
