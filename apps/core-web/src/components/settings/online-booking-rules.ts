import type { OnlineBookingSettings, UpdateOnlineBookingSettingsPayload } from '@/api/online-booking'

export type OnlineBookingRules = NonNullable<OnlineBookingSettings['rules']>
export type RuleKey = keyof OnlineBookingRules

/** Same bounds as the API (`ONLINE_BOOKING_RULE_LIMITS`); the backend stays the authority. */
export const RULE_LIMITS: Record<RuleKey, { min: number; max: number }> = {
  minLeadHours: { min: 0, max: 720 },
  maxDaysAhead: { min: 1, max: 365 },
  dailyOnlineCap: { min: 1, max: 100 },
  onlineSharePercent: { min: 1, max: 100 },
  holdTtlHours: { min: 2, max: 72 },
}

export const RULE_KEYS = Object.keys(RULE_LIMITS) as RuleKey[]

export function isRuleValid(key: RuleKey, raw: string): boolean {
  if (!/^\d+$/.test(raw.trim())) return false
  const value = Number(raw)
  return value >= RULE_LIMITS[key].min && value <= RULE_LIMITS[key].max
}

export function draftFromRules(rules: OnlineBookingRules): Record<RuleKey, string> {
  return Object.fromEntries(RULE_KEYS.map((key) => [key, String(rules[key])])) as Record<RuleKey, string>
}

/** Only changed fields are sent. */
export function changedRules(rules: OnlineBookingRules, draft: Record<RuleKey, string>): UpdateOnlineBookingSettingsPayload {
  const payload: UpdateOnlineBookingSettingsPayload = {}
  for (const key of RULE_KEYS) {
    if (Number(draft[key]) !== rules[key]) payload[key] = Number(draft[key])
  }
  return payload
}
