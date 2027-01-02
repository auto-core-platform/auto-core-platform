import { describe, expect, it } from 'vitest';
import {
  firstDayOfPreviousMonthOffset,
  planUiAuditLaborJobs,
  type LaborPlanMechanic,
  type PlannedLaborJob,
} from './ui-audit-labor-plan.js';

const MECHANICS: LaborPlanMechanic[] = [
  { id: 'hofer', site: 'main' },
  { id: 'brandl', site: 'main' },
  { id: 'bot', site: 'main' },
  { id: 'wallner', site: 'graz' },
];

// Vienna is UTC+1 in December. 2026-12-07 is a Monday.
const MONDAY_0100 = new Date('2026-12-07T00:00:00.000Z');
const MONDAY_1000 = new Date('2026-12-07T09:00:00.000Z');
const WEDNESDAY_1000 = new Date('2026-12-09T09:00:00.000Z');

const entriesOf = (jobs: PlannedLaborJob[]) =>
  jobs.flatMap((job) =>
    job.tasks.flatMap((task) =>
      task.entries.map((entry) => ({ ...entry, mechanicId: job.mechanicId })),
    ),
  );

/** Clocked and sold hours per mechanic for entries/invoices in [from, to). */
function hoursIn(jobs: PlannedLaborJob[], from: string, to: string) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  const totals = new Map<string, { clocked: number; sold: number }>();
  for (const job of jobs) {
    const total = totals.get(job.mechanicId) ?? { clocked: 0, sold: 0 };
    for (const task of job.tasks) {
      for (const entry of task.entries) {
        if (
          entry.startedAt.getTime() >= start &&
          entry.endedAt.getTime() <= end
        )
          total.clocked +=
            (entry.endedAt.getTime() - entry.startedAt.getTime()) / 3_600_000;
      }
    }
    const invoiced = job.invoiceDate.getTime();
    if (invoiced >= start && invoiced < end) {
      total.sold += job.tasks.reduce(
        (sum, task) => sum + task.standardHours,
        0,
      );
    }
    totals.set(job.mechanicId, total);
  }
  return totals;
}

describe('ui-audit-labor-plan', () => {
  it('starts on the first day of the previous month (Vienna calendar)', () => {
    expect(firstDayOfPreviousMonthOffset(MONDAY_1000)).toBe(-36); // 2026-11-01
    // 2027-01-01 00:30 Vienna is still 2026-12-31 in UTC.
    expect(
      firstDayOfPreviousMonthOffset(new Date('2026-12-31T23:30:00.000Z')),
    ).toBe(-31);
  });

  it.each([
    ['01:00', MONDAY_0100],
    ['10:00', MONDAY_1000],
  ])(
    'never plans an entry or invoice after now when seeded at %s Vienna time',
    (_label, now) => {
      const jobs = planUiAuditLaborJobs(MECHANICS, now);
      for (const entry of entriesOf(jobs)) {
        expect(entry.endedAt.getTime()).toBeLessThanOrEqual(now.getTime());
      }
      for (const job of jobs) {
        expect(job.invoiceDate.getTime()).toBeLessThanOrEqual(now.getTime());
      }
    },
  );

  it('stays in the past at every hour of the day', () => {
    for (let hour = 0; hour < 24; hour += 1) {
      const now = new Date(Date.UTC(2026, 11, 9, hour, 23));
      const jobs = planUiAuditLaborJobs(MECHANICS, now);
      const latest = Math.max(
        ...entriesOf(jobs).map((entry) => entry.endedAt.getTime()),
        ...jobs.map((job) => job.invoiceDate.getTime()),
      );
      expect(latest).toBeLessThanOrEqual(now.getTime());
    }
  });

  it('plans nothing for today at 01:00 and finished morning work at 10:00', () => {
    const today = Date.parse('2026-12-06T23:00:00.000Z'); // Monday 00:00 Vienna
    const early = entriesOf(planUiAuditLaborJobs(MECHANICS, MONDAY_0100));
    expect(early.some((entry) => entry.startedAt.getTime() >= today)).toBe(
      false,
    );
    const late = hoursIn(
      planUiAuditLaborJobs(MECHANICS, MONDAY_1000),
      '2026-12-06T23:00:00.000Z',
      '2026-12-07T23:00:00.000Z',
    );
    for (const mechanic of MECHANICS) {
      expect(late.get(mechanic.id)?.clocked).toBeGreaterThan(0);
      expect(late.get(mechanic.id)?.sold).toBeGreaterThan(0);
    }
  });

  it('fills the previous month and the current week for every mechanic', () => {
    const jobs = planUiAuditLaborJobs(MECHANICS, WEDNESDAY_1000);
    const november = hoursIn(
      jobs,
      '2026-10-31T23:00:00.000Z',
      '2026-11-30T23:00:00.000Z',
    );
    const week = hoursIn(
      jobs,
      '2026-12-06T23:00:00.000Z',
      '2026-12-13T23:00:00.000Z',
    );
    for (const mechanic of MECHANICS) {
      // 21 working days in November 2026, 8.5 h scheduled each.
      expect(november.get(mechanic.id)?.clocked).toBeGreaterThan(
        21 * 8.5 * 0.6,
      );
      expect(november.get(mechanic.id)?.sold).toBeGreaterThan(0);
      expect(week.get(mechanic.id)?.clocked).toBeGreaterThan(0);
      expect(week.get(mechanic.id)?.sold).toBeGreaterThan(0);
    }
    expect(jobs.every((job) => job.tasks.length > 0)).toBe(true);
    expect(new Set(jobs.map((job) => job.key)).size).toBe(jobs.length);
  });

  it('dates each invoice after the work it bills and keeps every job inside one month', () => {
    const viennaMonth = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Vienna',
      year: 'numeric',
      month: '2-digit',
    });
    for (const now of [MONDAY_1000, WEDNESDAY_1000]) {
      for (const job of planUiAuditLaborJobs(MECHANICS, now)) {
        const entries = job.tasks.flatMap((task) => task.entries);
        const lastEnd = Math.max(...entries.map((e) => e.endedAt.getTime()));
        expect(job.invoiceDate.getTime()).toBeGreaterThan(lastEnd);
        expect(job.invoiceDate.getTime()).toBeLessThanOrEqual(now.getTime());
        const months = new Set(
          entries.map((entry) => viennaMonth.format(entry.startedAt)),
        );
        expect(months.size).toBe(1);
      }
    }
  });

  it('mixes work over and under standard time', () => {
    const jobs = planUiAuditLaborJobs(MECHANICS, WEDNESDAY_1000);
    const ratios = jobs.flatMap((job) =>
      job.tasks.map((task) => {
        const clocked = task.entries.reduce(
          (sum, entry) =>
            sum + (entry.endedAt.getTime() - entry.startedAt.getTime()),
          0,
        );
        return clocked / 3_600_000 / task.standardHours;
      }),
    );
    expect(ratios.some((ratio) => ratio < 0.95)).toBe(true);
    expect(ratios.some((ratio) => ratio > 1.05)).toBe(true);

    const totals = hoursIn(
      jobs,
      '2026-01-01T00:00:00Z',
      '2027-01-01T00:00:00Z',
    );
    const efficiency = MECHANICS.map(
      (mechanic) =>
        totals.get(mechanic.id)!.sold / totals.get(mechanic.id)!.clocked,
    );
    expect(efficiency.some((value) => value > 1)).toBe(true);
    expect(efficiency.some((value) => value < 1)).toBe(true);
  });

  it('keeps a mechanic on one task at a time, Mon–Fri, outside the lunch break', () => {
    const jobs = planUiAuditLaborJobs(MECHANICS, WEDNESDAY_1000);
    const vienna = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Vienna',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    for (const mechanic of MECHANICS) {
      const own = entriesOf(jobs)
        .filter((entry) => entry.mechanicId === mechanic.id)
        .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
      for (const [index, entry] of own.entries()) {
        expect(entry.endedAt.getTime()).toBeGreaterThan(
          entry.startedAt.getTime(),
        );
        if (index > 0) {
          expect(entry.startedAt.getTime()).toBeGreaterThanOrEqual(
            own[index - 1].endedAt.getTime(),
          );
        }
        const part = (type: string) =>
          vienna.formatToParts(entry.startedAt).find((p) => p.type === type)
            ?.value;
        const time = `${part('hour')}:${part('minute')}`;
        expect(['Sat', 'Sun']).not.toContain(part('weekday'));
        expect(time >= '08:00' && time < '16:00').toBe(true);
        expect(time >= '12:00' && time < '12:30').toBe(false);
      }
    }
  });
});
