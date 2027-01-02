import { describe, expect, it, vi } from 'vitest';
import {
  collectSlotProposals,
  pickSlotProposals,
} from './workshop-planner.next-slots.js';

const slot = (bayId: string, start: string, end: string) => ({
  bayId,
  startAt: new Date(start),
  endAt: new Date(end),
});

const VIENNA = 'Europe/Vienna';
const starts = (slots: { startAt: Date }[]) =>
  slots.map((s) => s.startAt.toISOString());

describe('pickSlotProposals', () => {
  it('skips overlapping slots and keeps the given bay order at the same start', () => {
    const picked = pickSlotProposals(
      [
        slot('b2', '2026-12-08T07:00:00Z', '2026-12-08T10:00:00Z'),
        slot('b1', '2026-12-08T07:00:00Z', '2026-12-08T10:00:00Z'),
        slot('b1', '2026-12-08T07:30:00Z', '2026-12-08T10:30:00Z'),
        slot('b1', '2026-12-08T10:00:00Z', '2026-12-08T13:00:00Z'),
        slot('b2', '2026-12-09T07:00:00Z', '2026-12-09T10:00:00Z'),
      ],
      VIENNA,
    );
    expect(picked.map((s) => [s.bayId, s.startAt.toISOString()])).toEqual([
      ['b2', '2026-12-08T07:00:00.000Z'],
      ['b1', '2026-12-08T10:00:00.000Z'],
      ['b2', '2026-12-09T07:00:00.000Z'],
    ]);
  });

  it('caps the proposals per site day only when asked to', () => {
    const free = [7, 8, 9].map((h) =>
      slot('b1', `2026-12-08T0${h}:00:00Z`, `2026-12-08T0${h}:30:00Z`),
    );
    expect(pickSlotProposals(free, VIENNA, { maxPerDay: 2 })).toHaveLength(2);
    expect(pickSlotProposals(free, VIENNA)).toHaveLength(3);
    expect(pickSlotProposals([], VIENNA)).toEqual([]);
  });

  // 09.12.2026 is a Wednesday; Vienna is UTC+1, so 11:00Z is 12:00 local.
  const week = [
    slot('b1', '2026-12-08T07:00:00Z', '2026-12-08T09:00:00Z'),
    slot('b1', '2026-12-09T10:30:00Z', '2026-12-09T10:45:00Z'),
    slot('b1', '2026-12-09T11:00:00Z', '2026-12-09T13:00:00Z'),
  ];

  it('keeps only the wanted weekdays and the morning before 12:00 site time', () => {
    expect(
      starts(
        pickSlotProposals(week, VIENNA, {
          weekdays: '3,5',
          timeOfDay: 'morning',
        }),
      ),
    ).toEqual(['2026-12-09T10:30:00.000Z']);
  });

  it('counts 12:00 site time as afternoon', () => {
    expect(
      starts(pickSlotProposals(week, VIENNA, { timeOfDay: 'afternoon' })),
    ).toEqual(['2026-12-09T11:00:00.000Z']);
  });
});

describe('collectSlotProposals', () => {
  const daily = (weekStart: string) =>
    Promise.resolve(
      [0, 1].map((offset) => {
        const day = new Date(`${weekStart}T07:00:00Z`);
        day.setUTCDate(day.getUTCDate() + offset);
        return slot(
          'b1',
          day.toISOString(),
          new Date(day.getTime() + 3_600_000).toISOString(),
        );
      }),
    );
  const base = {
    fromDate: '2026-12-07',
    timeZone: VIENNA,
    preference: { maxPerDay: 2 },
  };

  it('reports more proposals and continues after the last one', async () => {
    const first = await collectSlotProposals({
      ...base,
      limit: 3,
      loadWeek: daily,
    });
    expect(first.hasMore).toBe(true);
    expect(starts(first.picked)).toEqual([
      '2026-12-07T07:00:00.000Z',
      '2026-12-08T07:00:00.000Z',
      '2026-12-14T07:00:00.000Z',
    ]);

    const loadWeek = vi.fn(daily);
    const next = await collectSlotProposals({
      ...base,
      limit: 3,
      after: first.picked[2].startAt,
      loadWeek,
    });
    expect(starts(next.picked)).toEqual([
      '2026-12-15T07:00:00.000Z',
      '2026-12-21T07:00:00.000Z',
      '2026-12-22T07:00:00.000Z',
    ]);
    expect(loadWeek.mock.calls[0][0]).toBe('2026-12-14');
  });

  it('stops after eight weeks and reports no more', async () => {
    const loadWeek = vi.fn(daily);
    const result = await collectSlotProposals({
      ...base,
      limit: 100,
      loadWeek,
    });
    expect(loadWeek).toHaveBeenCalledTimes(8);
    expect(result.picked).toHaveLength(16);
    expect(result.hasMore).toBe(false);
  });
});
