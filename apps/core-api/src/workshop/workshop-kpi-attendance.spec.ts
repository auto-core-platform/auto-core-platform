import { describe, expect, it } from 'vitest';
import { AttendanceEventType as T } from '@prisma/client';
import { summarizeAttendanceDay } from '../hr/hr-attendance-summary.js';
import {
  buildAttendanceIndex,
  type KpiAttendanceEvent,
} from './workshop-kpi-attendance.js';
import {
  localDateForInstant,
  localDateStartUtc,
} from './workshop-kpi-reports.math.js';

const TZ = 'Europe/Vienna';
const AFTER = new Date('2027-06-01T00:00:00Z');

const ev = (type: T, at: string): KpiAttendanceEvent => ({
  employee_id: 'emp-1',
  type,
  occurred_at: new Date(at),
});

function isoDays(from: string, to: string): string[] {
  const days: string[] = [];
  for (
    let d = new Date(`${from}T00:00:00Z`);
    d <= new Date(`${to}T00:00:00Z`);
    d = new Date(d.getTime() + 86_400_000)
  ) {
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

describe('buildAttendanceIndex (AUT-2589)', () => {
  it('splits 23:30-02:00 Vienna into 30 min and 120 min', () => {
    const index = buildAttendanceIndex(
      [
        ev(T.CLOCK_IN, '2026-12-13T22:30:00Z'),
        ev(T.CLOCK_OUT, '2026-12-14T01:00:00Z'),
      ],
      TZ,
      AFTER,
      { from: '2026-12-13', to: '2026-12-14' },
    );
    expect(index.minutes.get('emp-1:2026-12-13')).toBe(30);
    expect(index.minutes.get('emp-1:2026-12-14')).toBe(120);
  });

  it('counts a shift that started before the range (carry-in) from the range start', () => {
    const index = buildAttendanceIndex(
      [
        ev(T.CLOCK_IN, '2026-12-13T22:30:00Z'),
        ev(T.CLOCK_OUT, '2026-12-14T01:00:00Z'),
      ],
      TZ,
      AFTER,
      { from: '2026-12-14', to: '2026-12-14' },
    );
    expect(index.minutes.get('emp-1:2026-12-14')).toBe(120);
  });

  it('keeps DST days correct (25.10. has 25 h, 29.03. has 23 h)', () => {
    const index = buildAttendanceIndex(
      [
        ev(T.CLOCK_IN, '2026-10-24T20:00:00Z'), // 22:00 CEST
        ev(T.CLOCK_OUT, '2026-10-25T02:00:00Z'), // 03:00 CET, 6 h elapsed
        ev(T.CLOCK_IN, '2027-03-27T23:00:00Z'), // 00:00 CET
        ev(T.CLOCK_OUT, '2027-03-28T02:00:00Z'), // 04:00 CEST
      ],
      TZ,
      AFTER,
      { from: '2026-10-24', to: '2027-03-28' },
    );
    expect(index.minutes.get('emp-1:2026-10-24')).toBe(120);
    expect(index.minutes.get('emp-1:2026-10-25')).toBe(240);
    expect(index.minutes.get('emp-1:2027-03-28')).toBe(180);
  });

  it('contract: day totals add up to the clocked time for pseudo-random multi-day sequences', () => {
    let seed = 20261214;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let round = 0; round < 25; round++) {
      // Spans the 25.10. and the 29.03. changes in alternating rounds.
      let cursor = new Date(
        round % 2 ? '2027-03-26T05:00:00Z' : '2026-10-23T05:00:00Z',
      ).getTime();
      const events: KpiAttendanceEvent[] = [];
      let expected = 0;
      for (let shift = 0; shift < 4; shift++) {
        const start = cursor + Math.floor(rand() * 600) * 60_000;
        let at = start;
        events.push(ev(T.CLOCK_IN, new Date(at).toISOString()));
        const breaks = Math.floor(rand() * 3);
        for (let b = 0; b < breaks; b++) {
          const pauseAt = at + (30 + Math.floor(rand() * 400)) * 60_000;
          const backAt = pauseAt + (5 + Math.floor(rand() * 60)) * 60_000;
          events.push(ev(T.PAUSE, new Date(pauseAt).toISOString()));
          events.push(ev(T.CLOCK_IN, new Date(backAt).toISOString()));
          expected += (pauseAt - at) / 60_000;
          at = backAt;
        }
        const end = at + (30 + Math.floor(rand() * 900)) * 60_000;
        events.push(ev(T.CLOCK_OUT, new Date(end).toISOString()));
        expected += (end - at) / 60_000;
        cursor = end + Math.floor(rand() * 900) * 60_000;
      }
      const from = '2026-10-20';
      const to = round % 2 ? '2027-04-05' : '2026-11-05';
      const index = buildAttendanceIndex(events, TZ, AFTER, { from, to });
      const total = isoDays(from, to).reduce(
        (sum, d) => sum + (index.minutes.get(`emp-1:${d}`) ?? 0),
        0,
      );
      expect(total).toBe(expected);

      // The KPI index and the clock summary share one function: same number for every day.
      const summaryEvents = events.map((e) => ({
        type: e.type,
        occurredAt: e.occurred_at,
      }));
      for (const day of isoDays(from, to)) {
        const next = new Date(
          new Date(`${day}T00:00:00Z`).getTime() + 86_400_000,
        )
          .toISOString()
          .slice(0, 10);
        expect(index.minutes.get(`emp-1:${day}`) ?? 0).toBe(
          summarizeAttendanceDay(
            summaryEvents,
            AFTER,
            localDateStartUtc(day, TZ),
            localDateStartUtc(next, TZ),
          ).workMinutes,
        );
      }
      expect(localDateForInstant(AFTER, TZ)).toBe(index.today);
    }
  });
});
