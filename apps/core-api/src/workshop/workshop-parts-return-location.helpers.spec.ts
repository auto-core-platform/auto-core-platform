import { jest } from '@jest/globals';
import { applyStagedReturnBins } from './workshop-parts-return-location.helpers.js';

describe('applyStagedReturnBins (AUT-3125)', () => {
  const defaultLocations = {
    resolveWarehouseRootId: jest
      .fn<(...args: unknown[]) => Promise<string | null>>()
      .mockResolvedValue('wh-1'),
    lookup: jest
      .fn<(...args: unknown[]) => Promise<string | null>>()
      .mockResolvedValue('bin-default'),
  };

  it('replaces an unusable origin with the default bin, like the order cancel', async () => {
    const findFirst = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'bin-default', code: 'B-1', name: 'Fach' });
    const reservation: {
      quantity_staged: number;
      location_id: string | null;
      location: { id: string; code: string; name: string } | null;
    } = { quantity_staged: 2, location_id: 'bin-deleted', location: null };

    await applyStagedReturnBins({
      db: { storageLocation: { findFirst } } as never,
      tenantId: 'tenant-1',
      siteId: 'site-1',
      defaultLocations: defaultLocations as never,
      tasks: [
        {
          line_items: [
            { catalog_item_id: 'cat-1', parts_reservations: [reservation] },
          ],
        },
      ],
    });

    expect(reservation.location_id).toBe('bin-default');
    expect(reservation.location?.code).toBe('B-1');
  });
});
