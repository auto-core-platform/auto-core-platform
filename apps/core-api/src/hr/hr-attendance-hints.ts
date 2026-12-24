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
/** Event times and `now` count in whole minutes, like the day totals (AUT-3016). */
const toMinute = (at: Date) => new Date(minutes(at.getTime()) * 60000);

type Walk = {
  days: Map<string, DayTotal>;
  rests: Rest[];
  shiftDay: string | null;
  leftAt: Date | null;
  timezone: string;
};

function totalOf(walk: Walk, day: string): DayTotal {
  const found = walk.days.get(day) ?? { work: 0, breaks: 0 };
  walk.days.set(day, found);
  return found;
}

/** Kommen after Gehen: a long gap starts a new shift (and is a rest), a short one is a break. */
function comeBack(walk: Walk, at: Date, leftAt: Date): void {
  const gap = at.getTime() - leftAt.getTime();
  walk.leftAt = null;
  if (minutes(gap) < NEW_SHIFT_GAP_MINUTES) {
    if (walk.shiftDay) totalOf(walk, walk.shiftDay).breaks += gap;
    return;
  }
  const day = formatLocalDate(at, walk.timezone);
  walk.rests.push({ day, gap: minutes(gap) });
  if (day === walk.shiftDay) totalOf(walk, day).breaks += gap;
  walk.shiftDay = day;
}

/** Length of the interval an event opens; without a following event it runs to now for at most 24 h. */
function intervalMs(start: Date, next: Date | undefined, now: Date): number {
  const open = now.getTime() - start.getTime();
  const end = next ?? (open <= OPEN_INTERVAL_MAX_MS ? now : start);
  return Math.max(0, end.getTime() - start.getTime());
}

/**
 * Work and break minutes per local day. A shift belongs to the day it starts on (also over midnight); breaks are
 * PAUSE intervals and the off time between two shifts of the same day.
 */
function walkShifts(
  events: readonly SummaryEvent[],
  now: Date,
  timezone: string,
) {
  const sorted = [...events]
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
    .map((e) => ({ type: e.type, occurredAt: toMinute(e.occurredAt) }));
  const walk: Walk = {
    days: new Map(),
    rests: [],
    shiftDay: null,
    leftAt: null,
    timezone,
  };

  sorted.forEach((event, index) => {
    if (event.type === AttendanceEventType.CLOCK_OUT) {
      walk.leftAt = event.occurredAt;
      return;
    }
    if (event.type === AttendanceEventType.CLOCK_IN && walk.leftAt) {
      comeBack(walk, event.occurredAt, walk.leftAt);
    }
    walk.shiftDay ??= formatLocalDate(event.occurredAt, timezone);
    const length = intervalMs(
      event.occurredAt,
      sorted[index + 1]?.occurredAt,
      toMinute(now),
    );
    if (event.type === AttendanceEventType.CLOCK_IN) {
      totalOf(walk, walk.shiftDay).work += length;
    } else if (event.type === AttendanceEventType.PAUSE) {
      totalOf(walk, walk.shiftDay).breaks += length;
    }
  });
  return { days: walk.days, rests: walk.rests };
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

/** Recorded work of the `count` weeks up to `weekStart`, per week; `null` when no average is configured. */
function averageOf(
  weekStart: string,
  weekly: ReadonlyMap<string, number>,
  count: number | null,
): number | null {
  if (count === null || count <= 0) return null;
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    sum += weekly.get(addDays(weekStart, -7 * i)) ?? 0;
  }
  return Math.floor(sum / count);
}

function weekHints(
  week: AttendanceWeek,
  rules: AttendanceRuleProfile,
): AttendanceHint[] {
  const { weekStart, workMinutes, averageMinutes, averageWeeks } = week;
  const hints: AttendanceHint[] = [];
  const weeklyMax = rules.weeklyMaxMinutes;
  if (weeklyMax !== null && workMinutes > weeklyMax) {
    hints.push(dayHint('WEEKLY_WORK', weekStart, workMinutes, weeklyMax));
  }
  const max = rules.averageMaxMinutes;
  if (max !== null && averageMinutes !== null && averageMinutes > max) {
    hints.push(
      dayHint('AVERAGE_WORK', weekStart, averageMinutes, max, averageWeeks),
    );
  }
  return hints;
}

function weekSummary(
  weekStart: string,
  weekly: ReadonlyMap<string, number>,
  rules: AttendanceRuleProfile,
): { week: AttendanceWeek; hints: AttendanceHint[] } {
  const average = averageOf(weekStart, weekly, rules.averageWeeks);
  const week = {
    weekStart,
    workMinutes: weekly.get(weekStart) ?? 0,
    averageMinutes: average,
    averageWeeks: average === null ? null : rules.averageWeeks,
  };
  return { week, hints: weekHints(week, rules) };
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
