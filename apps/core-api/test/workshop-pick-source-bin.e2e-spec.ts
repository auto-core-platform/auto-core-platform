import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
} from './helpers/workshop-invoicing-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import { resolveTestMainSiteId } from './tenant-test-utils.js';

describe('Pick from a chosen bin (AUT-4086) (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let authToken: string;
  let customerId: string;
  let tenantId: string;
  let siteId: string;
  let bins: Record<'b03' | 'b12' | 'b20' | 'empty', string>;
  let sequence = 0;

  beforeAll(async () => {
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createWorkshopInvoicingSuite());
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const createBin = async (code: string) =>
      (
        await prisma.storageLocation.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            code,
            name: `Fach ${code}`,
            type: 'bin',
          },
        })
      ).id;
    bins = {
      b03: await createBin('B03'),
      b12: await createBin('B12'),
      b20: await createBin('B20'),
      empty: await createBin('B99'),
    };
  });

  // No tenant cleanup: picked stock leaves immutable ledger rows that point at the reservations.
  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  const api = () => request(app.getHttpServer());
  const bearer = () => `Bearer ${authToken}`;

  /** A line needing 2 pieces, with the given stock per bin. */
  async function createOrder(
    stock: Partial<Record<keyof typeof bins, number>>,
  ) {
    const stamp = `${Date.now()}-${(sequence += 1)}`;
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `BIN-${stamp}`,
        status: 'IN_PROGRESS',
        customer_id: customerId,
        vehicle_id: await createWorkshopVehicle(prisma, customerId),
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Brakes',
      },
    });
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `PK-SPLIT-${stamp}`,
        name: 'Split part',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: item.sku,
        description: item.name,
        quantity: 2,
        unit_price: 20,
        catalog_item_id: item.id,
      },
    });
    for (const [bin, quantity] of Object.entries(stock)) {
      await prisma.inventoryStock.create({
        data: {
          tenant_id: tenantId,
          catalog_item_id: item.id,
          site_id: siteId,
          location_id: bins[bin as keyof typeof bins],
          quantity_on_hand: quantity,
        },
      });
    }
    const tote = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: `BIN-TOTE-${stamp}`,
        name: 'Tote',
        type: 'staging_tote',
      },
    });
    return {
      orderId: order.id,
      lineId: line.id,
      itemId: item.id,
      toteId: tote.id,
    };
  }

  type Fixture = Awaited<ReturnType<typeof createOrder>>;

  const pick = (
    fixture: Fixture,
    items: Array<{ quantity: number; sourceLocationId?: string }>,
  ) =>
    api()
      .post(`/api/workshop/orders/${fixture.orderId}/pick-parts`)
      .set('Authorization', bearer())
      .send({
        destinationLocationId: fixture.toteId,
        items: items.map((item) => ({
          workshopTaskLineItemId: fixture.lineId,
          ...item,
        })),
      });

  /** On-hand and reserved quantity per bin, read from the database. */
  async function stockByBin(fixture: Fixture) {
    const rows = await prisma.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        catalog_item_id: fixture.itemId,
        location_id: { in: Object.values(bins) },
      },
    });
    const names = new Map(Object.entries(bins).map(([name, id]) => [id, name]));
    return Object.fromEntries(
      rows.map((row) => [
        names.get(row.location_id),
        [Number(row.quantity_on_hand), Number(row.quantity_reserved)],
      ]),
    );
  }

  it('WHEN a part lies in two bins THEN availability names each bin with its quantity', async () => {
    const fixture = await createOrder({ b03: 1, b12: 1 });

    const res = await api()
      .get(`/api/workshop/orders/${fixture.orderId}/pick-availability`)
      .set('Authorization', bearer())
      .expect(200);

    expect(
      res.body.lines[0].bins
        .map((bin: { code: string; planned: string }) => [
          bin.code,
          bin.planned,
        ])
        .sort(),
    ).toEqual([
      ['B03', '1'],
      ['B12', '1'],
    ]);
  });

  it('WHEN another bin is named THEN exactly that bin is booked', async () => {
    const fixture = await createOrder({ b03: 2, b20: 2 });

    const res = await pick(fixture, [
      { quantity: 2, sourceLocationId: bins.b20 },
    ]).expect(201);

    expect(res.body.movedLines[0].allocations).toEqual([
      expect.objectContaining({ sourceLocationId: bins.b20, quantity: 2 }),
    ]);
    expect(await stockByBin(fixture)).toEqual({ b03: [2, 0], b20: [0, 0] });
  });

  it('WHEN the line is reserved elsewhere THEN the reservation moves to the named bins', async () => {
    const fixture = await createOrder({ b03: 1, b12: 1, b20: 1 });
    // A partial pick without a bin, then the reservation of the rest is placed on B03 or B12 by hand.
    const reserved = await prisma.inventoryStock.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        catalog_item_id: fixture.itemId,
        location_id: bins.b03,
      },
    });
    await prisma.inventoryStock.update({
      where: { id: reserved.id, tenant_id: tenantId },
      data: { quantity_reserved: 1 },
    });
    await prisma.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: fixture.lineId,
        quantity: 1,
        kind: 'ON_HAND',
        status: 'OPEN',
        location_id: bins.b03,
      },
    });

    await pick(fixture, [
      { quantity: 1, sourceLocationId: bins.b12 },
      { quantity: 1, sourceLocationId: bins.b20 },
    ]).expect(201);

    expect(await stockByBin(fixture)).toEqual({
      b03: [1, 0],
      b12: [0, 0],
      b20: [0, 0],
    });
  });

  it.each([
    [
      'a bin without the part',
      () => bins.empty,
      'WORKSHOP_PICK_INSUFFICIENT_STOCK',
    ],
    [
      'a bin with too little stock',
      () => bins.b03,
      'WORKSHOP_PICK_INSUFFICIENT_STOCK',
    ],
    [
      'a location that is no bin of the site',
      () => '00000000-0000-4000-8000-000000000000',
      'WORKSHOP_PICK_SOURCE_LOCATION_UNAVAILABLE',
    ],
  ])(
    'WHEN %s is named THEN a coded error and nothing is booked',
    async (_name, binId, code) => {
      const fixture = await createOrder({ b03: 1, b12: 1 });

      const res = await pick(fixture, [
        { quantity: 2, sourceLocationId: binId() },
      ]).expect(422);

      expect(res.body.code).toBe(code);
      expect(await stockByBin(fixture)).toEqual({ b03: [1, 0], b12: [1, 0] });
    },
  );
});
