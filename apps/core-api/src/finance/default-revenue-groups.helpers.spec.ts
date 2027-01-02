import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  assertDefaultRevenueGroupsValid,
  loadDefaultRevenueGroups,
  revenueGroupColumns,
} from './default-revenue-groups.helpers.js';

function db(settings: Record<string, number | null> | null) {
  return {
    financeSettings: { findFirst: vi.fn().mockResolvedValue(settings) },
    revenueGroup: {
      findMany: vi.fn().mockResolvedValue([
        { id: 1, name: 'Arbeit 20%', is_active: true },
        { id: 2, name: 'Nebenleistungen 20%', is_active: true },
        { id: 3, name: 'Alt', is_active: false },
      ]),
      count: vi.fn(),
    },
  };
}

describe('default revenue groups (AUT-2595)', () => {
  it('resolves the configured default per source with the current name', async () => {
    const result = await loadDefaultRevenueGroups(
      db({
        default_revenue_group_labor_id: 1,
        default_revenue_group_fee_id: 2,
        default_revenue_group_vehicle_margin_id: null,
        default_revenue_group_manual_id: 99,
      }) as never,
      't1',
    );
    expect(result.labor).toEqual({ id: 1, name: 'Arbeit 20%' });
    expect(result.fee).toEqual({ id: 2, name: 'Nebenleistungen 20%' });
    expect(result.vehicle_margin).toBeUndefined();
    expect(result.manual).toBeUndefined();
    expect(result.named?.get('Arbeit 20%')?.id).toBe(1);
  });

  it('does not use a deactivated group as default', async () => {
    const result = await loadDefaultRevenueGroups(
      db({
        default_revenue_group_labor_id: 3,
        default_revenue_group_fee_id: null,
        default_revenue_group_vehicle_margin_id: null,
        default_revenue_group_manual_id: null,
      }) as never,
      't1',
    );
    expect(result.labor).toBeUndefined();
  });

  it('has no defaults without settings', async () => {
    const result = await loadDefaultRevenueGroups(db(null) as never, 't1');
    expect(result.labor).toBeUndefined();
  });

  it('writes id and name, or both null without a group', () => {
    expect(revenueGroupColumns({ id: 1, name: 'Arbeit 20%' })).toEqual({
      revenue_group_id: 1,
      revenue_group_name: 'Arbeit 20%',
    });
    expect(revenueGroupColumns(undefined)).toEqual({
      revenue_group_id: null,
      revenue_group_name: null,
    });
  });

  it('rejects a default that is not an active group of the tenant', async () => {
    const store = db(null);
    store.revenueGroup.count.mockResolvedValue(1);
    await expect(
      assertDefaultRevenueGroupsValid(store as never, 't1', {
        labor: 1,
        fee: 5,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts active groups and clearing a default', async () => {
    const store = db(null);
    store.revenueGroup.count.mockResolvedValue(2);
    await expect(
      assertDefaultRevenueGroupsValid(store as never, 't1', {
        labor: 1,
        fee: 2,
        manual: null,
      }),
    ).resolves.toBeUndefined();
    await expect(
      assertDefaultRevenueGroupsValid(store as never, 't1', { labor: null }),
    ).resolves.toBeUndefined();
  });
});
