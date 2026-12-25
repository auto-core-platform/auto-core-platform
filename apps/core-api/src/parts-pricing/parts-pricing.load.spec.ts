import { CostBearer } from '@prisma/client';
import { groupPricingDb } from './group-db.spec.support.js';
import { priceParts } from './parts-pricing.load.js';

const db = () =>
  groupPricingDb({
    customers: { driver: 'WERK', leasing: 'FLEET' },
    payers: [
      { brand_id: null, parts_price_group_id: 'FLEET' },
      { brand_id: 7, parts_price_group_id: 'MAKE' },
    ],
  });

describe('which price group decides (AUT-4354, spec cases 12, 13, 23, 31)', () => {
  it.each([
    ['the order customer', 'driver', CostBearer.CUSTOMER, null, 'WERK'],
    ['the bill-to customer', 'leasing', CostBearer.CUSTOMER, null, 'FLEET'],
    ['a sales document', 'driver', null, null, 'WERK'],
    ['warranty: payer of the make', 'driver', CostBearer.WARRANTY, 7, 'MAKE'],
    ['warranty: default payer', 'driver', CostBearer.WARRANTY, 8, 'FLEET'],
    ['internal: payer of the make', 'driver', CostBearer.INTERNAL, 7, 'MAKE'],
    ['internal without a vehicle', null, CostBearer.INTERNAL, null, 'FLEET'],
    ['goodwill: base price', 'driver', CostBearer.GOODWILL, 7, null],
    ['no customer', null, CostBearer.CUSTOMER, null, null],
    ['customer without group', 'walk-in', CostBearer.CUSTOMER, null, null],
  ])('%s', async (_case, customerId, costBearer, make, group) => {
    const world = db();
    jest
      .mocked(world.vehicle.findFirst)
      .mockResolvedValue({ make_brand_id: make } as never);

    const prices = await priceParts(
      world,
      'tenant-1',
      { customerId, costBearer, vehicleId: make ? 'vehicle-1' : null },
      ['part-1'],
    );

    expect(prices.get('part-1')!.groupCode).toBe(group);
  });
});
