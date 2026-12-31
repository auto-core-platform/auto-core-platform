import { describe, expect, it, jest } from '@jest/globals';
import { TyreSwapService } from './tyre-swap.service.js';

const OUTGOING = '11111111-1111-4111-8111-111111111111';
const INCOMING = '22222222-2222-4222-8222-222222222222';

function setup() {
  const write = () => Promise.resolve({ id: 'created' });
  const tyreStorage = {
    planLocationEvent: jest.fn((..._args: unknown[]) => Promise.resolve(write)),
    planSetCreate: jest.fn((..._args: unknown[]) => Promise.resolve(write)),
    findOne: jest.fn((id: string) => Promise.resolve({ id })),
  };
  const prisma = {
    $transaction: (run: (tx: object) => unknown) =>
      run({ workshopTask: { findMany: () => Promise.resolve([]) } }),
    tyreSet: { findFirst: () => Promise.resolve(null) },
    tyreSetEvent: { findFirst: () => Promise.resolve(null) },
  };
  const tenantContext = {
    getTenantId: () => Promise.resolve('tenant-1'),
    getAuthenticatedUser: () => ({ userId: 'user-1', role: 'ADMIN' }),
    getRole: () => 'ADMIN',
  };
  const siteContext = { getSiteId: () => Promise.resolve('site-1') };
  const service = new TyreSwapService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    tyreStorage as never,
  );
  return { service, tyreStorage };
}

const wheels = [{ position: 'FL', treadMiddleMm: 5 }] as never;
const shared = {
  workshopOrderId: 'order-1',
  outgoingId: OUTGOING,
  locationId: 'rack-1',
  binLabel: 'A3',
  odometer: 88000,
};
const extras = {
  note: 'Trotz Warnung ausgegeben',
  wheels,
  weightClass: 'OVER_3500_KG' as const,
  billStorageFee: true,
};
const placement = {
  workshopOrderId: 'order-1',
  odometer: 88000,
  locationId: 'rack-1',
  binLabel: 'A3',
  wheels,
  weightClass: 'OVER_3500_KG',
  billStorageFee: true,
};

describe('TyreSwapService', () => {
  it('puts the note on the check-out and the measurement and fee on the known removed set', async () => {
    const { service, tyreStorage } = setup();

    await service.swap({ ...shared, ...extras, incomingId: INCOMING });

    expect(tyreStorage.planLocationEvent.mock.calls).toEqual([
      [
        OUTGOING,
        'CHECK_OUT',
        {
          workshopOrderId: 'order-1',
          odometer: 88000,
          note: 'Trotz Warnung ausgegeben',
        },
      ],
      [INCOMING, 'CHECK_IN', placement],
    ]);
  });

  it('creates a new removed set with the measurement and fee', async () => {
    const { service, tyreStorage } = setup();
    const newSet = {
      customerId: 'customer-1',
      vehicleId: 'vehicle-1',
      label: 'Sommer',
      season: 'SUMMER' as const,
    };

    await service.swap({ ...shared, ...extras, newSet });

    expect(tyreStorage.planSetCreate.mock.calls[0]?.[0]).toEqual({
      ...newSet,
      ...placement,
    });
  });

  it('passes a confirmed other owner on to the check-out (AUT-4161)', async () => {
    const { service, tyreStorage } = setup();

    await service.swap({
      ...shared,
      incomingId: INCOMING,
      confirmOtherOwner: true,
    });

    expect(tyreStorage.planLocationEvent.mock.calls[0]?.[2]).toMatchObject({
      confirmOtherOwner: true,
    });
  });
});
