import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createRoleBearer } from './helpers/role-session.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
} from './helpers/workshop-invoicing-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';

describe('Part not found in its bin (AUT-4108) (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let authToken: string;
  let customerId: string;
  let tenantId: string;
  let siteId: string;
  let sequence = 0;

  beforeAll(async () => {
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createWorkshopInvoicingSuite());
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
  });

  // No tenant cleanup: stock corrections leave immutable ledger rows.
  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  const api = () => request(app.getHttpServer());
  const bearer = () => `Bearer ${authToken}`;

  const createLocation = async (
    code: string,
    type: 'bin' | 'staging_tote' = 'bin',
  ) =>
    (
      await prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code,
          name: `Fach ${code}`,
          type,
        },
      })
    ).id;

  /** A line needing 2 pieces; 3 pieces in bin A, 4 in bin B. */
  async function createOrder() {
    const stamp = `${Date.now()}-${(sequence += 1)}`;
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `NF-${stamp}`,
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
        sku: `NF-${stamp}`,
        name: 'Missing part',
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
    const binA = await createLocation(`A-${stamp}`);
    const binB = await createLocation(`B-${stamp}`);
    for (const [locationId, quantity] of [
      [binA, 3],
      [binB, 4],
    ] as const) {
      await prisma.inventoryStock.create({
        data: {
          tenant_id: tenantId,
          catalog_item_id: item.id,
          site_id: siteId,
          location_id: locationId,
          quantity_on_hand: quantity,
        },
      });
    }
    return {
      orderId: order.id,
      orderNumber: order.order_number,
      lineId: line.id,
      itemId: item.id,
      binA,
      binB,
    };
  }

  type Fixture = Awaited<ReturnType<typeof createOrder>>;

  const report = (
    fixture: Fixture,
    countedQuantity: number,
    token = authToken,
  ) =>
    api()
      .post(
        `/api/workshop/orders/${fixture.orderId}/pick-lines/${fixture.lineId}/not-found`,
      )
      .set('Authorization', `Bearer ${token}`)
      .send({ locationId: fixture.binA, countedQuantity });

  async function demandFor(fixture: Fixture) {
    const res = await api()
      .get('/api/parts-requisitions/shortages')
      .query({ workshopOrderId: fixture.orderId })
      .set('Authorization', bearer())
      .expect(200);
    return res.body.data as Array<{
      shortageQuantity: string;
      notFoundBin: string | null;
    }>;
  }

  const stockAt = async (fixture: Fixture, locationId: string) => {
    const row = await prisma.inventoryStock.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        catalog_item_id: fixture.itemId,
        location_id: locationId,
      },
    });
    return [Number(row.quantity_on_hand), Number(row.quantity_reserved)];
  };

  async function reserveInBinA(fixture: Fixture) {
    await api()
      .post('/api/parts-reservations')
      .set('Authorization', bearer())
      .send({
        workshopTaskLineItemId: fixture.lineId,
        quantity: 2,
        locationId: fixture.binA,
      })
      .expect(201);
  }

  it('WHEN the bin is empty THEN the reservation is freed, the bin is flagged for a recount and the demand list names the reason', async () => {
    const fixture = await createOrder();
    await reserveInBinA(fixture);
    expect(await demandFor(fixture)).toEqual([]);
    expect(await stockAt(fixture, fixture.binA)).toEqual([3, 2]);

    const res = await report(fixture, 0).expect(201);

    expect(res.body.expectedQuantity).toBe('3');
    expect(res.body.otherBins).toEqual([
      expect.objectContaining({ id: fixture.binB, available: '4' }),
    ]);
    // Not corrected by the report itself.
    expect(await stockAt(fixture, fixture.binA)).toEqual([3, 0]);
    const demand = await demandFor(fixture);
    expect(demand).toHaveLength(1);
    expect(Number(demand[0].shortageQuantity)).toBe(2);
    expect(demand[0].notFoundBin).toContain('Fach A-');
    const count = await prisma.inventoryCount.findFirstOrThrow({
      where: { tenant_id: tenantId, count_number: res.body.countNumber },
      include: { lines: true },
    });
    expect(count.status).toBe('COUNTING');
    expect(count.description).toContain(fixture.orderNumber);
    expect(count.created_by_user_id).not.toBeNull();
    expect(count.lines).toEqual([
      expect.objectContaining({
        location_id: fixture.binA,
        recount_requested: true,
      }),
    ]);
  });

  it('WHEN one of two is there THEN only the missing piece goes to the demand list, and a second report reuses the count', async () => {
    const fixture = await createOrder();
    await reserveInBinA(fixture);

    const first = await report(fixture, 1).expect(201);
    const second = await report(fixture, 1).expect(201);

    expect(second.body.countNumber).toBe(first.body.countNumber);
    expect(await stockAt(fixture, fixture.binA)).toEqual([3, 1]);
    const demand = await demandFor(fixture);
    expect(Number(demand[0].shortageQuantity)).toBe(1);
  });

  it('WHEN one piece is already in the tote THEN it stays reserved and only the rest goes to the demand list', async () => {
    const fixture = await createOrder();
    await reserveInBinA(fixture);
    await api()
      .post(`/api/workshop/orders/${fixture.orderId}/pick-parts`)
      .set('Authorization', bearer())
      .send({
        destinationLocationId: await createLocation(
          `TOTE-${fixture.lineId}`,
          'staging_tote',
        ),
        items: [{ workshopTaskLineItemId: fixture.lineId, quantity: 1 }],
      })
      .expect(201);

    await report(fixture, 0).expect(201);

    expect(await stockAt(fixture, fixture.binA)).toEqual([2, 0]);
    const demand = await demandFor(fixture);
    expect(Number(demand[0].shortageQuantity)).toBe(1);
  });

  it('WHEN a permitted user corrects the stock THEN the movement names the person and the order', async () => {
    const fixture = await createOrder();
    const res = await report(fixture, 0).expect(201);

    await api()
      .post(`/api/inventory/${fixture.itemId}/adjust`)
      .set('Authorization', bearer())
      .send({
        locationId: fixture.binA,
        countedQuantity: 0,
        expectedQuantity: Number(res.body.expectedQuantity),
        reason: 'SHRINKAGE',
        note: `Nicht gefunden · Auftrag ${fixture.orderNumber}`,
      })
      .expect(204);

    expect(await stockAt(fixture, fixture.binA)).toEqual([0, 0]);
    const movement = await prisma.inventoryTransaction.findFirstOrThrow({
      where: { tenant_id: tenantId, item_id: fixture.itemId },
    });
    expect(movement.note).toContain(fixture.orderNumber);
    expect(movement.created_by_user_id).not.toBeNull();
  });

  it('WHEN the counted quantity is not below the stock THEN nothing changes', async () => {
    const fixture = await createOrder();

    const res = await report(fixture, 3).expect(422);

    expect(res.body.code).toBe('PICK_NOT_FOUND_NOTHING_MISSING');
    expect(await demandFor(fixture)).toEqual([
      expect.objectContaining({ notFoundBin: null }),
    ]);
  });

  it.each(['TECH', 'ACCOUNTING'] as const)(
    'answers 403 to a %s',
    async (role) => {
      const fixture = await createOrder();
      const token = await createRoleBearer(
        app,
        basePrisma,
        { tenantId } as Parameters<typeof createRoleBearer>[2],
        siteId,
        role,
      );

      await report(fixture, 0, token).expect(403);
    },
  );

  it('answers 404 to another tenant', async () => {
    const fixture = await createOrder();
    const foreign = await createTestTenant(basePrisma);
    const token = createTestAuthToken(app.get(AuthService), foreign);

    await report(fixture, 0, token).expect(404);
  });
});
