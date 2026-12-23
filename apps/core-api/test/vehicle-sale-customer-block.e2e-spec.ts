import request from 'supertest';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';

/** AUT-3573: a customer blocked for invoicing gets neither the vehicle nor an invoice. */
describe('Vehicle sale to a blocked customer (e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  const auth = () => `Bearer ${suite.authToken}`;
  const post = (url: string) =>
    request(suite.app.getHttpServer()).post(url).set('Authorization', auth());

  const setBlock = (block_level: 'NONE' | 'INVOICING' | 'ALL') =>
    suite.prisma.customer.update({
      where: { id: suite.buyerId },
      data: {
        block_level,
        block_reason: block_level === 'NONE' ? null : 'Offene Posten',
      },
    });

  async function draftSale(tag: string) {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 10000,
    });
    const created = await post('/api/vehicle-sales')
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: suite.buyerId,
        sale_price: 12000,
      })
      .expect(201);
    return {
      saleId: created.body.id as string,
      vehicleId: received.vehicle_id as string,
    };
  }

  it.each(['INVOICING', 'ALL'] as const)(
    'refuses the vehicle invoice for block level %s and changes nothing',
    async (level) => {
      await setBlock('NONE');
      const { saleId, vehicleId } = await draftSale(`BLK${level}`);
      await setBlock(level);

      const res = await post(`/api/vehicle-sales/${saleId}/finalize`).expect(
        400,
      );
      expect(res.body.code).toBe('VEHICLE_SALE_CUSTOMER_BLOCKED');

      const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
        where: { id: saleId },
      });
      expect(sale.status).toBe('DRAFT');
      const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
        where: { id: vehicleId },
      });
      expect(vehicle.stock_status).toBe('IN_STOCK');
      await expect(
        suite.prisma.invoice.count({ where: { vehicle_sale_id: saleId } }),
      ).resolves.toBe(0);
    },
  );

  it('invoices the sale once the block is lifted', async () => {
    await setBlock('ALL');
    const { saleId } = await draftSale('BLKLIFTED');
    await post(`/api/vehicle-sales/${saleId}/finalize`).expect(400);

    await setBlock('NONE');
    const res = await post(`/api/vehicle-sales/${saleId}/finalize`).expect(201);
    expect(res.body.status).toBe('INVOICED');
    await expect(
      suite.prisma.invoice.count({ where: { vehicle_sale_id: saleId } }),
    ).resolves.toBe(1);
  });
});
