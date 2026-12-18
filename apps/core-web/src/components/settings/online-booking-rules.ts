import type {
  OnlineBookingSettings,
  UpdateOnlineBookingSettingsPayload,
} from "@/api/online-booking";

export type OnlineBookingRules = NonNullable<OnlineBookingSettings["rules"]>;
export type RuleKey = keyof OnlineBookingRules;

/** Same bounds as the API (`ONLINE_BOOKING_RULE_LIMITS`); the backend stays the authority. */
export const RULE_LIMITS: Record<RuleKey, { min: number; max: number }> = {
  minLeadHours: { min: 0, max: 720 },
  maxDaysAhead: { min: 1, max: 365 },
  dailyOnlineCap: { min: 1, max: 100 },
  onlineSharePercent: { min: 1, max: 100 },
  holdTtlHours: { min: 2, max: 72 },
};

export const RULE_KEYS = Object.keys(RULE_LIMITS) as RuleKey[];

export function isRuleValid(key: RuleKey, raw: string): boolean {
  if (!/^\d+$/.test(raw.trim())) return false;
  const value = Number(raw);
  return value >= RULE_LIMITS[key].min && value <= RULE_LIMITS[key].max;
}

export function draftFromRules(
  rules: OnlineBookingRules,
): Record<RuleKey, string> {
  return Object.fromEntries(
    RULE_KEYS.map((key) => [key, String(rules[key])]),
  ) as Record<RuleKey, string>;
}

/** Only changed fields are sent. */
export function changedRules(
  rules: OnlineBookingRules,
  draft: Record<RuleKey, string>,
): UpdateOnlineBookingSettingsPayload {
  const payload: UpdateOnlineBookingSettingsPayload = {};
  for (const key of RULE_KEYS) {
    if (Number(draft[key]) !== rules[key]) payload[key] = Number(draft[key]);
  }
  return payload;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Booking window of a draft: `[now + lead, now + horizon]`, or null while a value is invalid or the lead swallows the horizon (the API answers ONLINE_BOOKING_WINDOW_EMPTY). */
export function bookableWindow(
  draft: Record<RuleKey, string>,
  now: Date,
): { from: Date; to: Date } | null {
  if (
    !isRuleValid("minLeadHours", draft.minLeadHours) ||
    !isRuleValid("maxDaysAhead", draft.maxDaysAhead)
  )
    return null;
  const from = new Date(now.getTime() + Number(draft.minLeadHours) * HOUR_MS);
  const to = new Date(now.getTime() + Number(draft.maxDaysAhead) * DAY_MS);
  return from.getTime() > to.getTime() ? null : { from, to };
}

/** Both fields are valid on their own, yet together they leave no bookable time. */
export function isWindowEmpty(
  draft: Record<RuleKey, string>,
  now: Date,
): boolean {
  return (
    isRuleValid("minLeadHours", draft.minLeadHours) &&
    isRuleValid("maxDaysAhead", draft.maxDaysAhead) &&
    bookableWindow(draft, now) === null
  );
}
