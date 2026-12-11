import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createWorkshopInvoicingSuite,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';

describe('Workshop order search by part line and plate (AUT-2050) (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let authToken: string;
  let customerId: string;
  let tenantId: string;
  let orderNumber: string;
  let otherOrderNumber: string;
  const suffix = randomUUID().slice(0, 4).toUpperCase();
  const plate = `W-77${suffix.replace(/\D/g, '1')}UA`;

  async function createOrder(withPlate: string | null, itemNo: string) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Audi',
        model: 'A4',
        year: 2020,
        vin: `VIN-S-${randomUUID()}`,
        customer_id: customerId,
        ...(withPlate
          ? { plate: withPlate, plate_normalized: withPlate.replace(/-/g, '') }
          : {}),
      },
    });
    const order = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ customerId, vehicleId: vehicle.id, odometer: 1, fuelLevel: 50 })
      .expect(201);
    const task = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${order.body.id}/tasks`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ title: 'Bremsen' })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${order.body.id}/tasks/${task.body.id}/line-items`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'PART',
            itemNo,
            description: `Brake pad ${suffix}`,
            qty: 1,
            unitPrice: 10,
          },
        ],
      })
      .expect(200);
    return order.body.order_number as string;
  }

  beforeAll(async () => {
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createWorkshopInvoicingSuite());
    orderNumber = await createOrder(plate, `BP-${suffix}-1014`);
    otherOrderNumber = await createOrder(null, 'ZZ-9999');
  });

  afterAll(async () => {
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  async function search(term: string): Promise<string[]> {
    const res = await request(app.getHttpServer())
      .get('/api/workshop/orders')
      .query({ search: term, pageSize: 100 })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    return (res.body.data as Array<{ order_number: string }>).map(
      (row) => row.order_number,
    );
  }

  it.each([`BP-${suffix}-1014`, `bp${suffix.toLowerCase()}1014`, `bp ${suffix} 1014`])(
    'finds the order by part number "%s"',
    async (term) => {
      const found = await search(term);
      expect(found).toContain(orderNumber);
      expect(found).not.toContain(otherOrderNumber);
    },
  );

  it('finds the order by part description', async () => {
    expect(await search(`Brake pad ${suffix}`)).toContain(orderNumber);
  });

  it('finds the order by the plate without hyphen', async () => {
    const found = await search(plate.replace(/-/g, '').toLowerCase());
    expect(found).toContain(orderNumber);
    expect(found).not.toContain(otherOrderNumber);
  });

  it('returns nothing for an unknown part', async () => {
    expect(await search('NOPE-0000-XYZ')).toEqual([]);
  });
});
