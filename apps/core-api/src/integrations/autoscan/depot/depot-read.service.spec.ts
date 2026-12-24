import { describe, expect, it, jest } from '@jest/globals';
import { ScannerDepotReadService } from './depot-read.service.js';

describe('ScannerDepotReadService', () => {
  it('does not take an owner change as the storage change date (AUT-4161)', async () => {
    const findEvents = jest.fn((..._args: unknown[]) => Promise.resolve([]));
    const row = {
      id: 'set-1',
      vehicle_id: null,
      location: null,
      vehicle: null,
      customer: { first_name: 'Test', last_name: 'Kunde', company_name: null },
      dot_codes: [],
    };
    const prisma = {
      tyreSet: { findFirst: () => Promise.resolve(row) },
      tyreSetEvent: { findMany: findEvents },
      tyreMeasurement: {
        findMany: () => Promise.resolve([]),
        groupBy: () => Promise.resolve([]),
      },
    };
    const service = new ScannerDepotReadService(
      prisma as never,
      { getTenantId: () => Promise.resolve('tenant-1') } as never,
    );

    await service.findById('set-1', { siteId: 'site-1' } as never);

    expect(findEvents.mock.calls[0]?.[0]).toMatchObject({
      where: { event_type: { notIn: ['INSPECTED', 'OWNER_CHANGED'] } },
    });
  });
});
