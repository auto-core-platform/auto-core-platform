import { describe, expect, it, jest } from '@jest/globals';
import { VehicleSaleStatus } from '@prisma/client';
import { VehicleSaleTradeInService } from './vehicle-sale-trade-in.service.js';

function serviceFor(status: VehicleSaleStatus) {
  const prisma = {
    vehicleSale: {
      findFirst: jest.fn(async () => ({ id: 'sale-1', status })),
    },
  };
  return new VehicleSaleTradeInService(
    prisma as never,
    { getTenantId: async () => 'tenant-1' } as never,
    { listAuthorizedSiteIds: async () => ['site-1'] } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe.each([VehicleSaleStatus.INVOICED, VehicleSaleStatus.CANCELLED])(
  'VehicleSaleTradeInService on a %s sale',
  (status) => {
    const refusal = {
      response: { code: 'VEHICLE_SALE_EDIT_NOT_DRAFT' },
    };

    it('refuses to save a trade-in with the edit code', async () => {
      await expect(
        serviceFor(status).upsert('sale-1', {} as never),
      ).rejects.toMatchObject(refusal);
    });

    it('refuses to remove a trade-in with the edit code', async () => {
      await expect(serviceFor(status).remove('sale-1')).rejects.toMatchObject(
        refusal,
      );
    });
  },
);
