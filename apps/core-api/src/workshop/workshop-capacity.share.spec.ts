import { describe, expect, it, vi } from 'vitest';
import { EmployeeRole } from '@prisma/client';
import { effectiveHours } from './workshop-planner.hours.js';
import { buildCapacityMechanics } from './workshop-capacity.mechanics.js';
import { applyShare, loadProductiveShares } from './workshop-capacity.share.js';

describe('productive share as capacity (AUT-3066)', () => {
  const sharesFor = (records: object[]) => {
    const findMany = vi.fn().mockResolvedValue(records);
    return {
      findMany,
      load: loadProductiveShares(
        { employeeProductivity: { findMany } } as never,
        't1',
      ),
    };
  };

  it('presets mechanics with 100 and apprentices with 50 percent, per tenant', async () => {
    const { findMany, load } = sharesFor([]);
    const shareOf = await load;

    expect(shareOf({ id: 'a', role: EmployeeRole.MECHANIC }, '2030-01-07')).toBe(100);
    expect(shareOf({ id: 'b', role: EmployeeRole.APPRENTICE }, '2030-01-07')).toBe(50);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: 't1' } }),
    );
  });

  it('scales the day capacity with the share in force on that date', () => {
    const openingHours = [1, 2].map((weekday) => ({
      weekday,
      is_closed: false,
      open_time: '08:00',
      close_time: '16:00',
    }));
    const [row] = buildCapacityMechanics({
      siteId: 's1',
      orders: [],
      days: ['2030-01-07', '2030-01-08'].map((date) => ({
        date,
        hours: effectiveHours(date, [], openingHours),
      })),
      mechanics: [
        {
          id: 'a',
          name: 'Apprentice',
          schedules: [],
          leaves: [],
          sharePercentOn: (date) => (date === '2030-01-07' ? 50 : 75),
        },
      ],
    });

    expect(row.days.map((day) => day.capacityHours)).toEqual([4, 6]);
  });

  it('keeps unknown target hours unknown', () => {
    expect(applyShare(null, 50)).toBeNull();
    expect(applyShare(7.7, 50)).toBe(3.85);
  });
});
