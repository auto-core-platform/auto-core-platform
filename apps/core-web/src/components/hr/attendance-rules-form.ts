import type { AttendanceRuleProfile } from '@/api/hr-attendance-rules'

export type RuleKey = keyof AttendanceRuleProfile

/** `hours` fields are typed as hours (4,5) and stored as minutes; the others are stored as typed. */
export const RULE_FIELDS: ReadonlyArray<{ key: RuleKey; unit: 'hours' | 'minutes' | 'weeks'; max: number; zeroAllowed?: boolean }> = [
  { key: 'dailyMaxMinutes', unit: 'hours', max: 24 * 60 },
  { key: 'weeklyMaxMinutes', unit: 'hours', max: 7 * 24 * 60 },
  { key: 'averageMaxMinutes', unit: 'hours', max: 7 * 24 * 60 },
  { key: 'averageWeeks', unit: 'weeks', max: 52 },
  { key: 'restMinMinutes', unit: 'hours', max: 48 * 60 },
  { key: 'breakAfterMinutes', unit: 'hours', max: 24 * 60, zeroAllowed: true },
  { key: 'breakMinMinutes', unit: 'minutes', max: 24 * 60 },
  { key: 'longBreakAfterMinutes', unit: 'hours', max: 24 * 60, zeroAllowed: true },
  { key: 'longBreakMinMinutes', unit: 'minutes', max: 24 * 60 },
]

export type RuleDraft = Record<RuleKey, string>

export function toDraft(profile: AttendanceRuleProfile): RuleDraft {
  return Object.fromEntries(
    RULE_FIELDS.map(({ key, unit }) => {
      const value = profile[key]
      if (value === null) return [key, '']
      return [key, String(unit === 'hours' ? Math.round((value / 60) * 100) / 100 : value)]
    }),
  ) as RuleDraft
}

/** Empty = not checked (`null`); `undefined` = not a valid value. */
export function parseRuleValue(text: string, field: (typeof RULE_FIELDS)[number]): number | null | undefined {
  const trimmed = text.trim().replace(',', '.')
  if (trimmed === '') return null
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return undefined
  const value = field.unit === 'hours' ? Math.round(Number(trimmed) * 60) : Number(trimmed)
  const min = field.zeroAllowed ? 0 : 1
  return Number.isInteger(value) && value >= min && value <= field.max ? value : undefined
}

/** The stored profile of a draft, or `null` while any field is invalid. */
export function parseDraft(draft: RuleDraft): AttendanceRuleProfile | null {
  const entries = RULE_FIELDS.map((field) => [field.key, parseRuleValue(draft[field.key], field)] as const)
  if (entries.some(([, value]) => value === undefined)) return null
  return Object.fromEntries(entries) as AttendanceRuleProfile
}

/** `null` (follow the country default) when nothing differs from it. */
export function toStoredProfile(profile: AttendanceRuleProfile, fallback: AttendanceRuleProfile): AttendanceRuleProfile | null {
  return RULE_FIELDS.every(({ key }) => profile[key] === fallback[key]) ? null : profile
}
