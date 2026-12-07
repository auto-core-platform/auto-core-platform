import { pickSlotProposals } from './workshop-planner.next-slots.js';

const slot = (bayId: string, start: string, end: string) => ({
  bayId,
  startAt: new Date(start),
  endAt: new Date(end),
});

describe('pickSlotProposals', () => {
  it('skips slots that overlap the previous proposal and ignores duplicate bays', () => {
    const picked = pickSlotProposals(
      [
        slot('b2', '2026-12-08T07:00:00Z', '2026-12-08T10:00:00Z'),
        slot('b1', '2026-12-08T07:00:00Z', '2026-12-08T10:00:00Z'),
        slot('b1', '2026-12-08T07:30:00Z', '2026-12-08T10:30:00Z'),
        slot('b1', '2026-12-08T10:00:00Z', '2026-12-08T13:00:00Z'),
        slot('b2', '2026-12-09T07:00:00Z', '2026-12-09T10:00:00Z'),
      ],
      5,
    );
    expect(picked.map((s) => [s.bayId, s.startAt.toISOString()])).toEqual([
      ['b1', '2026-12-08T07:00:00.000Z'],
      ['b1', '2026-12-08T10:00:00.000Z'],
      ['b2', '2026-12-09T07:00:00.000Z'],
    ]);
  });

  it('stops at the limit and returns an empty list for no slots', () => {
    const many = [0, 1, 2, 3].map((d) =>
      slot('b1', `2026-12-0${d + 1}T07:00:00Z`, `2026-12-0${d + 1}T10:00:00Z`),
    );
    expect(pickSlotProposals(many, 2)).toHaveLength(2);
    expect(pickSlotProposals([], 5)).toEqual([]);
  });
});
