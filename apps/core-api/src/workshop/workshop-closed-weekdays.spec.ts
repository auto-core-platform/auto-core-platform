import { afterEach, describe, expect, it, vi } from 'vitest';
import { recalcChangedClosedWeekdays } from './workshop-closed-weekdays.js';
import { WorkshopHolidayChangeHooks } from './workshop-holiday-change-hooks.js';

const week = (closed: number[]) =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    is_closed: closed.includes(weekday),
  }));

describe('recalcChangedClosedWeekdays', () => {
  const result = {
    recalculatedLeaves: 2,
    refundedMinutes: 1020,
    skippedLeaves: 0,
  };

  function hooksWithHandler() {
    const hooks = new WorkshopHolidayChangeHooks();
    const handler = vi.fn().mockResolvedValue(result);
    hooks.register(handler);
    return { hooks, handler };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('re-charges from today in the site timezone when a rest day changes', async () => {
    vi.useFakeTimers({ now: new Date('2030-03-04T23:30:00.000Z') });
    const { hooks, handler } = hooksWithHandler();

    await expect(
      recalcChangedClosedWeekdays(
        hooks,
        'Europe/Vienna',
        week([7]),
        week([3, 7]),
      ),
    ).resolves.toEqual(result);

    expect(handler).toHaveBeenCalledWith('2030-03-05', undefined);
  });

  it('leaves vacation alone when the rest days stay the same', async () => {
    const { hooks, handler } = hooksWithHandler();

    await expect(
      recalcChangedClosedWeekdays(hooks, 'Europe/Vienna', week([7]), week([7])),
    ).resolves.toMatchObject({ recalculatedLeaves: 0 });

    expect(handler).not.toHaveBeenCalled();
  });
});
