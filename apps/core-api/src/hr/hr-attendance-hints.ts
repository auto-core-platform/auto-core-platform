import { AttendanceEventType } from '@prisma/client';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';
import type { AttendanceRuleProfile } from './hr-attendance-rules.js';
import type { SummaryEvent } from './hr-attendance-summary.js';

export const ATTENDANCE_HINT_KINDS = [
  'DAILY_WORK',
  'WEEKLY_WORK',
  'AVERAGE_WORK',
  'REST',
  'BREAK',
] as const;

export type AttendanceHintKind = (typeof ATTENDANCE_HINT_KINDS)[number];

export type AttendanceHint = {
  kind: AttendanceHintKind;
  /** Local day of the hint; weekly and average hints use the Monday of the week. */
  day: string;
  actualMinutes: number;
  limitMinutes: number;
  /** Weeks of the average, for AVERAGE_WORK only. */
  weeks: number | null;
};

export type AttendanceWeek = {
  weekStart: string;
  workMinutes: number;
  averageMinutes: number | null;
  averageWeeks: number | null;
};

/** A shorter gap between Gehen and Kommen is a break inside the shift, not a new shift. */
export const NEW_SHIFT_GAP_MINUTES = 60;
/** An interval without a following event counts up to now only this long (a forgotten Gehen does not). */
const OPEN_INTERVAL_MAX_MS = 24 * 3_600_000;

type DayTotal = { work: number; breaks: number };
type Rest = { day: string; gap: number };

export function addDays(day: string, amount: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

/** Monday of the calendar week of `day`. */
export function weekStartOf(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

const minutes = (ms: number) => Math.floor(ms / 60000);

/**
 * Work and break minutes per local day. A shift belongs to the day it starts on (also over midnight); breaks are
 * PAUSE intervals and the off time between two shifts of the same day.
 */
function walkShifts(
  events: readonly SummaryEvent[],
  now: Date,
  timezone: string,
) {
  const sorted = [...events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );
  const days = new Map<string, DayTotal>();
  const rests: Rest[] = [];
  let shiftDay: string | null = null;
  let leftAt: Date | null = null;
  const total = (day: string) => {
    const found = days.get(day) ?? { work: 0, breaks: 0 };
    days.set(day, found);
    return found;
  };

  sorted.forEach((event, index) => {
    if (event.type === AttendanceEventType.CLOCK_OUT) {
      leftAt = event.occurredAt;
      return;
    }
    if (event.type === AttendanceEventType.CLOCK_IN && leftAt) {
      const gap = event.occurredAt.getTime() - leftAt.getTime();
      const day = formatLocalDate(event.occurredAt, timezone);
      if (minutes(gap) >= NEW_SHIFT_GAP_MINUTES) {
        rests.push({ day, gap: minutes(gap) });
        if (day === shiftDay) total(day).breaks += gap;
        shiftDay = day;
      } else if (shiftDay) {
        total(shiftDay).breaks += gap;
      }
      leftAt = null;
    }
    shiftDay ??= formatLocalDate(event.occurredAt, timezone);
    const next = sorted[index + 1]?.occurredAt;
    const open = now.getTime() - event.occurredAt.getTime();
    const end = next ?? (open <= OPEN_INTERVAL_MAX_MS ? now : event.occurredAt);
    const length = Math.max(0, end.getTime() - event.occurredAt.getTime());
    if (event.type === AttendanceEventType.CLOCK_IN) {
      total(shiftDay).work += length;
    } else if (event.type === AttendanceEventType.PAUSE) {
      total(shiftDay).breaks += length;
    }
  });
  return { days, rests };
}

function dayHint(
  kind: AttendanceHintKind,
  day: string,
  actualMinutes: number,
  limitMinutes: number,
  weeks: number | null = null,
): AttendanceHint {
  return { kind, day, actualMinutes, limitMinutes, weeks };
}

function requiredBreak(
  work: number,
  rules: AttendanceRuleProfile,
): number | null {
  const tiers = [
    [rules.longBreakAfterMinutes, rules.longBreakMinMinutes],
    [rules.breakAfterMinutes, rules.breakMinMinutes],
  ];
  const tier = tiers.find(
    ([after, min]) => after !== null && min !== null && work > after,
  );
  return tier?.[1] ?? null;
}

function checkDay(
  day: string,
  total: DayTotal,
  rules: AttendanceRuleProfile,
): AttendanceHint[] {
  const work = minutes(total.work);
  const pause = minutes(total.breaks);
  const hints: AttendanceHint[] = [];
  if (rules.dailyMaxMinutes !== null && work > rules.dailyMaxMinutes) {
    hints.push(dayHint('DAILY_WORK', day, work, rules.dailyMaxMinutes));
  }
  const needed = requiredBreak(work, rules);
  if (needed !== null && pause < needed) {
    hints.push(dayHint('BREAK', day, pause, needed));
  }
  return hints;
}

function weekSummary(
  weekStart: string,
  weekly: ReadonlyMap<string, number>,
  rules: AttendanceRuleProfile,
): { week: AttendanceWeek; hints: AttendanceHint[] } {
  const work = weekly.get(weekStart) ?? 0;
  const count = rules.averageWeeks;
  let average: number | null = null;
  if (count !== null && count > 0) {
    let sum = 0;
    for (let i = 0; i < count; i += 1) {
      sum += weekly.get(addDays(weekStart, -7 * i)) ?? 0;
    }
    average = Math.floor(sum / count);
  }
  const hints: AttendanceHint[] = [];
  if (rules.weeklyMaxMinutes !== null && work > rules.weeklyMaxMinutes) {
    hints.push(dayHint('WEEKLY_WORK', weekStart, work, rules.weeklyMaxMinutes));
  }
  const max = rules.averageMaxMinutes;
  if (max !== null && average !== null && average > max) {
    hints.push(dayHint('AVERAGE_WORK', weekStart, average, max, count));
  }
  return {
    week: {
      weekStart,
      workMinutes: work,
      averageMinutes: average,
      averageWeeks: average === null ? null : count,
    },
    hints,
  };
}

/**
 * Hints and week totals of one employee for the local days [from, to]. `events` are the effective events from
 * the start of the averaging period up to the end of the week of `to`. `rulesFor` picks adult or youth per day.
 */
export function evaluateAttendanceHints(
  events: readonly SummaryEvent[],
  options: {
    from: string;
    to: string;
    now: Date;
    timezone: string;
    rulesFor: (day: string) => AttendanceRuleProfile;
  },
): { hints: AttendanceHint[]; weeks: AttendanceWeek[] } {
  const { from, to, now, timezone, rulesFor } = options;
  const inRange = (day: string) => day >= from && day <= to;
  const { days, rests } = walkShifts(events, now, timezone);
  const hints: AttendanceHint[] = [];

  for (const [day, total] of days) {
    if (inRange(day)) hints.push(...checkDay(day, total, rulesFor(day)));
  }
  for (const { day, gap } of rests) {
    const min = rulesFor(day).restMinMinutes;
    if (inRange(day) && min !== null && gap < min) {
      hints.push(dayHint('REST', day, gap, min));
    }
  }

  const weekly = new Map<string, number>();
  for (const [day, total] of days) {
    const week = weekStartOf(day);
    weekly.set(week, (weekly.get(week) ?? 0) + minutes(total.work));
  }
  const weeks: AttendanceWeek[] = [];
  for (let start = weekStartOf(from); start <= to; start = addDays(start, 7)) {
    // A week without work cannot raise a hint of its own and is left out.
    if (!weekly.get(start)) continue;
    const summary = weekSummary(start, weekly, rulesFor(start));
    weeks.push(summary.week);
    hints.push(...summary.hints);
  }

  hints.sort((a, b) => a.day.localeCompare(b.day));
  return { hints, weeks };
}
