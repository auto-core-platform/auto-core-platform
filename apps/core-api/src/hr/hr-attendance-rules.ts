/**
 * AUT-3010: working time hint limits. ACP only shows hints and never blocks a punch. Values are preset by the
 * country of the business (AT, DE) and can be changed per tenant; `null` means "not checked".
 */
export type AttendanceRuleProfile = {
  dailyMaxMinutes: number | null;
  weeklyMaxMinutes: number | null;
  averageMaxMinutes: number | null;
  averageWeeks: number | null;
  restMinMinutes: number | null;
  /** A break of at least `breakMinMinutes` is expected above `breakAfterMinutes` of work. */
  breakAfterMinutes: number | null;
  breakMinMinutes: number | null;
  longBreakAfterMinutes: number | null;
  longBreakMinMinutes: number | null;
};

export type AttendanceRules = {
  adult: AttendanceRuleProfile;
  youth: AttendanceRuleProfile;
};

export const RULE_KEYS = [
  'dailyMaxMinutes',
  'weeklyMaxMinutes',
  'averageMaxMinutes',
  'averageWeeks',
  'restMinMinutes',
  'breakAfterMinutes',
  'breakMinMinutes',
  'longBreakAfterMinutes',
  'longBreakMinMinutes',
] as const;

const EMPTY_PROFILE: AttendanceRuleProfile = {
  dailyMaxMinutes: null,
  weeklyMaxMinutes: null,
  averageMaxMinutes: null,
  averageWeeks: null,
  restMinMinutes: null,
  breakAfterMinutes: null,
  breakMinMinutes: null,
  longBreakAfterMinutes: null,
  longBreakMinMinutes: null,
};

const h = (hours: number) => hours * 60;

const AT: AttendanceRules = {
  adult: {
    ...EMPTY_PROFILE,
    dailyMaxMinutes: h(12),
    weeklyMaxMinutes: h(60),
    averageMaxMinutes: h(48),
    averageWeeks: 17,
    restMinMinutes: h(11),
    breakAfterMinutes: h(6),
    breakMinMinutes: 30,
  },
  youth: {
    ...EMPTY_PROFILE,
    dailyMaxMinutes: h(8),
    weeklyMaxMinutes: h(40),
    restMinMinutes: h(12),
    breakAfterMinutes: h(4.5),
    breakMinMinutes: 30,
  },
};

const DE: AttendanceRules = {
  adult: {
    ...EMPTY_PROFILE,
    dailyMaxMinutes: h(10),
    weeklyMaxMinutes: h(60),
    averageMaxMinutes: h(48),
    averageWeeks: 24,
    restMinMinutes: h(11),
    breakAfterMinutes: h(6),
    breakMinMinutes: 30,
    longBreakAfterMinutes: h(9),
    longBreakMinMinutes: 45,
  },
  // The business enters the values for youths itself.
  youth: EMPTY_PROFILE,
};

export function countryDefaultRules(country: string): AttendanceRules {
  return country === 'DE' ? DE : AT;
}

function isValue(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && value >= 0);
}

function readProfile(
  stored: unknown,
  fallback: AttendanceRuleProfile,
): AttendanceRuleProfile {
  if (typeof stored !== 'object' || stored === null) return fallback;
  const record = stored as Record<string, unknown>;
  const out = { ...fallback };
  for (const key of RULE_KEYS) {
    const value = record[key];
    if (isValue(value)) out[key] = value;
  }
  return out;
}

/** Stored tenant values (`Tenant.attendance_rules`) over the country default, per profile. */
export function resolveRules(
  stored: unknown,
  country: string,
): AttendanceRules {
  const defaults = countryDefaultRules(country);
  const record = (
    typeof stored === 'object' && stored !== null ? stored : {}
  ) as {
    adult?: unknown;
    youth?: unknown;
  };
  return {
    adult: readProfile(record.adult, defaults.adult),
    youth: readProfile(record.youth, defaults.youth),
  };
}
