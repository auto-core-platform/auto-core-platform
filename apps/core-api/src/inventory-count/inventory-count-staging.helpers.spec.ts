import { describe, expect, it, vi } from 'vitest';
import { LocationType, PartsReservationStatus, Prisma } from '@prisma/client';
import {
  filterZeroableUncountedLineIds,
  loadStagedQuantitiesByLineKey,
  loadStagingContextForLines,
} from './inventory-count-staging.helpers.js';

import Decimal = Prisma.Decimal;

describe('inventory-count-staging.helpers (AUT-3153)', () => {
  it('loads staged quantities scoped to tenant_id and site_id and sums per item/tote', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        quantity_staged: new Decimal(2),
        workshop_task_line_item: {
          catalog_item_id: 'item-1',
          workshop_task: {
            workshop_order: { staging_location_id: 'tote-1' },
          },
        },
      },
      {
        quantity_staged: new Decimal(1),
        workshop_task_line_item: {
          catalog_item_id: 'item-1',
          workshop_task: {
            workshop_order: { staging_location_id: 'tote-1' },
          },
        },
      },
    ]);
    const db = { partsReservation: { findMany } } as never;

    const result = await loadStagedQuantitiesByLineKey(
      db,
      'tenant-1',
      'site-1',
      ['item-1'],
      ['tote-1'],
    );

    expect(result.get('item-1|tote-1')?.toString()).toBe('3');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          detached_at: null,
          status: { not: PartsReservationStatus.CANCELLED },
          workshop_task_line_item: expect.objectContaining({
            workshop_task: {
              workshop_order: expect.objectContaining({
                tenant_id: 'tenant-1',
                site_id: 'site-1',
              }),
            },
          }),
        }),
      }),
    );
  });

  it('loads order links and hasStagedParts only for staging_tote lines', async () => {
    const partsReservationFindMany = vi.fn().mockResolvedValue([
      {
        workshop_task_line_item: {
          catalog_item_id: 'item-1',
          workshop_task: {
            workshop_order: {
              id: 'wo-1',
              order_number: 'WO-2026-0070',
              staging_location_id: 'tote-1',
            },
          },
        },
      },
    ]);
    const workshopOrderFindMany = vi.fn().mockResolvedValue([
      {
        id: 'wo-1',
        order_number: 'WO-2026-0070',
        staging_location_id: 'tote-1',
      },
    ]);
    const db = {
      partsReservation: { findMany: partsReservationFindMany },
      workshopOrder: { findMany: workshopOrderFindMany },
    } as never;

    const context = await loadStagingContextForLines(
      db,
      { tenantId: 'tenant-1', siteId: 'site-1' },
      [
        {
          catalog_item_id: 'item-1',
          location_id: 'tote-1',
          location: { type: LocationType.staging_tote },
        },
        {
          catalog_item_id: 'item-2',
          location_id: 'bin-1',
          location: { type: LocationType.bin },
        },
      ],
    );

    expect(context.get('item-1|tote-1')).toEqual({
      stagingOrderId: 'wo-1',
      stagingOrderNumber: 'WO-2026-0070',
      hasStagedParts: true,
    });
    expect(context.get('item-2|bin-1')).toBeUndefined();
  });

  it('filterZeroableUncountedLineIds skips staging totes with staged parts but keeps regular bins and empty totes', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        quantity_staged: new Decimal(2),
        workshop_task_line_item: {
          catalog_item_id: 'item-1',
          workshop_task: {
            workshop_order: { staging_location_id: 'tote-1' },
          },
        },
      },
    ]);
    const tx = { partsReservation: { findMany } } as never;

    const ids = await filterZeroableUncountedLineIds(
      tx,
      { tenantId: 'tenant-1', siteId: 'site-1' },
      [
        {
          id: 'line-bin',
          catalog_item_id: 'item-1',
          location_id: 'bin-1',
          location: { type: LocationType.bin },
        },
        {
          id: 'line-staged-tote',
          catalog_item_id: 'item-1',
          location_id: 'tote-1',
          location: { type: LocationType.staging_tote },
        },
        {
          id: 'line-unstaged-tote',
          catalog_item_id: 'item-2',
          location_id: 'tote-2',
          location: { type: LocationType.staging_tote },
        },
      ],
    );

    expect(ids).toEqual(['line-bin', 'line-unstaged-tote']);
  });
});
