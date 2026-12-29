import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestTenantMember,
} from './tenant-test-utils.js';

describe('Workshop free-text PART lines (AUT-972) (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let authToken: string;
  let customerId: string;
  let tenantId: string;

  beforeAll(async () => {
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createWorkshopInvoicingSuite());
  });

  afterAll(async () => {
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  async function createOrderWithTask() {
    const vehicleId = await createWorkshopVehicle(prisma, customerId);
    const orderRes = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        odometer: 88000,
        fuelLevel: 50,
        notes: 'Free-text part scenario',
      })
      .expect(201);

    const taskRes = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderRes.body.id}/tasks`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ title: 'General repair' })
      .expect(201);

    return {
      orderId: orderRes.body.id as string,
      taskId: taskRes.body.id as string,
    };
  }

  it('sets free-text PART lines without PENDING_PICK when line items are replaced', async () => {
    const { orderId, taskId } = await createOrderWithTask();

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-90',
            description: 'Work',
            qty: 1,
            unitPrice: 90,
          },
          {
            type: 'PART',
            itemNo: 'MISC-FT',
            description: 'Free-text consumable',
            qty: 1,
            unitPrice: 10,
          },
        ],
      })
      .expect(200);

    const partLine = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId, type: 'PART' },
      select: { part_execution_status: true, catalog_item_id: true },
    });
    expect(partLine.catalog_item_id).toBeNull();
    expect(partLine.part_execution_status).toBeNull();
  });

  it('allows DONE when the task only has labor and free-text PART lines', async () => {
    const { orderId, taskId } = await createOrderWithTask();

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-90',
            description: 'Work',
            qty: 1,
            unitPrice: 90,
          },
          {
            type: 'PART',
            itemNo: 'MISC-FT',
            description: 'Free-text consumable',
            qty: 1,
            unitPrice: 10,
          },
        ],
      })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(200);

    const doneRes = await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'DONE' })
      .expect(200);

    expect(
      doneRes.body.tasks.find((task: { id: string }) => task.id === taskId)
        ?.status,
    ).toBe('DONE');
  });

  it('allows draft invoicing when all tasks are DONE with only free-text PART lines', async () => {
    const { orderId, taskId } = await createOrderWithTask();

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-90',
            description: 'Work',
            qty: 1,
            unitPrice: 90,
          },
          {
            type: 'PART',
            itemNo: 'MISC-FT',
            description: 'Free-text consumable',
            qty: 1,
            unitPrice: 10,
          },
        ],
      })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'DONE' })
      .expect(200);

    const invoiceRes = await request(app.getHttpServer())
      .post('/api/invoices/drafts')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ workshopOrderId: orderId })
      .expect(201);

    expect(invoiceRes.body.workshop_order_id).toBe(orderId);
    expect(invoiceRes.body.items.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects parts reservation for a free-text PART line with NOT_A_CATALOG_LINE', async () => {
    const { orderId, taskId } = await createOrderWithTask();

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'PART',
            itemNo: 'MISC-FT',
            description: 'Free-text consumable',
            qty: 1,
            unitPrice: 10,
          },
        ],
      })
      .expect(200);

    const partLine = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId, type: 'PART' },
      select: { id: true },
    });
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
      select: { id: true },
    });
    const location = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: site.id,
        code: `AUT972-BIN-${Date.now()}`,
        name: 'Parts bin',
        type: 'bin',
      },
      select: { id: true },
    });

    const res = await request(app.getHttpServer())
      .post('/api/parts-reservations')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        workshopTaskLineItemId: partLine.id,
        quantity: 1,
        locationId: location.id,
      })
      .expect(422);

    expect(JSON.stringify(res.body)).toContain('NOT_A_CATALOG_LINE');
    expect(
      await prisma.partsReservation.count({
        where: { workshop_task_line_item_id: partLine.id },
      }),
    ).toBe(0);
  });

  // AUT-988: the CANCELLED filter dropped NULL-status free-text lines, so pick-parts answered 404 instead of 422.
  it('rejects pick-parts for a NULL-status free-text PART line with 422, not 404', async () => {
    const { orderId, taskId } = await createOrderWithTask();

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'PART',
            itemNo: 'MISC-FT-PICK',
            description: 'Free-text pick attempt',
            qty: 2,
            unitPrice: 10,
          },
        ],
      })
      .expect(200);

    const partLine = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId, type: 'PART', tenant_id: tenantId },
      select: { id: true, part_execution_status: true },
    });
    expect(partLine.part_execution_status).toBeNull();
    const order = await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'IN_PROGRESS' },
      select: { site_id: true },
    });
    if (!order.site_id) throw new Error('Workshop order has no site');
    const tote = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: order.site_id,
        code: `AUT988-TOTE-${Date.now()}`,
        name: 'Staging tote',
        type: 'staging_tote',
      },
      select: { id: true },
    });

    const res = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/pick-parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        destinationLocationId: tote.id,
        items: [{ workshopTaskLineItemId: partLine.id, quantity: 1 }],
      })
      .expect(422);

    expect(res.body.message).toBe(
      'Only catalog-backed part lines can be picked.',
    );
  });

  it('still blocks DONE and invoicing for catalog-backed PENDING_PICK lines', async () => {
    const { orderId, taskId } = await createOrderWithTask();
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT972-CAT-${Date.now()}`,
        name: 'Catalog pad',
        cost_price: 12,
        retail_price: 24,
      },
    });
    await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: catalogItem.sku,
        description: catalogItem.name,
        quantity: 1,
        unit_price: 24,
        catalog_item_id: catalogItem.id,
      },
    });

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'DONE' })
      .expect(409);

    await prisma.workshopTask.update({
      where: { id: taskId },
      data: { status: 'DONE' },
    });
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'COMPLETED' },
    });

    await request(app.getHttpServer())
      .post('/api/invoices/drafts')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ workshopOrderId: orderId })
      .expect(409);
  });

  it('saves a stock part from the line search as PENDING_PICK, lists it for picking and blocks DONE (AUT-2022)', async () => {
    const { orderId, taskId } = await createOrderWithTask();
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT2022-CAT-${Date.now()}`,
        name: 'Search pad',
        cost_price: 12,
        retail_price: 74,
      },
    });
    const mainSiteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: mainSiteId,
        code: `AUT2022-BIN-${Date.now()}`,
        name: 'Search bin',
        type: 'bin',
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: catalogItem.id,
        site_id: mainSiteId,
        location_id: bin.id,
        quantity_on_hand: 14,
      },
    });

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'PART',
            itemNo: catalogItem.sku,
            description: catalogItem.name,
            qty: 2,
            unitPrice: 74,
            catalogItemId: catalogItem.id,
          },
        ],
      })
      .expect(200);

    const row = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId, type: 'PART' },
      select: {
        id: true,
        catalog_item_id: true,
        part_execution_status: true,
      },
    });
    expect(row.catalog_item_id).toBe(catalogItem.id);
    expect(row.part_execution_status).toBe('PENDING_PICK');

    // Same as the catalog path: the new line holds an OPEN ON_HAND reservation for the full quantity.
    const reservations = await prisma.partsReservation.findMany({
      where: { tenant_id: tenantId, workshop_task_line_item_id: row.id },
    });
    expect(reservations).toEqual([
      expect.objectContaining({ kind: 'ON_HAND', status: 'OPEN' }),
    ]);
    expect(Number(reservations[0].quantity)).toBe(2);

    // The pick list is built from the order's catalog-backed PART lines.
    const detail = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const detailLines = detail.body.tasks.flatMap(
      (task: { lineItems: Array<Record<string, unknown>> }) => task.lineItems,
    );
    expect(detailLines).toEqual([
      expect.objectContaining({
        itemNo: catalogItem.sku,
        catalogItemId: catalogItem.id,
        partExecutionStatus: 'PENDING_PICK',
      }),
    ]);

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'DONE' })
      .expect(409);
  });

  it('reserves the right quantity for a raised line and for a second line of the same part (AUT-4074)', async () => {
    const { orderId, taskId } = await createOrderWithTask();
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT4074-CAT-${Date.now()}`,
        name: 'Oil filter',
        cost_price: 4,
        retail_price: 85,
      },
    });
    const mainSiteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: mainSiteId,
        code: `AUT4074-BIN-${Date.now()}`,
        name: 'Filter bin',
        type: 'bin',
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: catalogItem.id,
        site_id: mainSiteId,
        location_id: bin.id,
        quantity_on_hand: 14,
      },
    });
    const part = {
      type: 'PART',
      itemNo: catalogItem.sku,
      description: catalogItem.name,
      catalogItemId: catalogItem.id,
    };
    const save = (version: number, items: object[]) =>
      request(app.getHttpServer())
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ expectedLineItemsVersion: version, items })
        .expect(200);
    const reservedPerLine = async () => {
      const lines = await prisma.workshopTaskLineItem.findMany({
        where: { workshop_task_id: taskId },
        select: {
          unit_price: true,
          parts_reservations: {
            where: { status: 'OPEN' },
            select: { quantity: true },
          },
        },
        orderBy: { unit_price: 'asc' },
      });
      return lines.map((line) => [
        Number(line.unit_price),
        line.parts_reservations.reduce((sum, r) => sum + Number(r.quantity), 0),
      ]);
    };

    await save(0, [{ ...part, qty: 1, unitPrice: 10 }]);
    const { id } = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId },
      select: { id: true },
    });

    await save(1, [{ ...part, id, qty: 2, unitPrice: 10 }]);
    expect(await reservedPerLine()).toEqual([[10, 2]]);

    await save(2, [
      { ...part, id, qty: 2, unitPrice: 10 },
      { ...part, qty: 1, unitPrice: 85 },
    ]);
    expect(await reservedPerLine()).toEqual([
      [10, 2],
      [85, 1],
    ]);
  });

  it('rejects a catalogItemId of another tenant with 400 and saves nothing (AUT-2022)', async () => {
    const { orderId, taskId } = await createOrderWithTask();
    const otherTenant = await createTestTenant(basePrisma, 'aut2022-other');
    try {
      const foreignItem = await createTenantAwarePrisma(
        basePrisma,
        otherTenant.tenantId,
      ).catalogItem.create({
        data: {
          tenant_id: otherTenant.tenantId,
          sku: `AUT2022-FOREIGN-${Date.now()}`,
          name: 'Foreign pad',
          cost_price: 1,
          retail_price: 2,
        },
      });

      await request(app.getHttpServer())
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          expectedLineItemsVersion: 0,
          items: [
            {
              type: 'PART',
              itemNo: foreignItem.sku,
              description: foreignItem.name,
              qty: 1,
              unitPrice: 2,
              catalogItemId: foreignItem.id,
            },
          ],
        })
        .expect(400);

      expect(
        await prisma.workshopTaskLineItem.count({
          where: { workshop_task_id: taskId },
        }),
      ).toBe(0);
    } finally {
      await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId).catch(
        () => undefined,
      );
    }
  });

  // AUT-2466: the line search adds typed text as free-text labor, part or fee.
  it('saves free-text LABOR, PART and FEE lines without stock reference, reservation or stock movement (AUT-2466)', async () => {
    const { orderId, taskId } = await createOrderWithTask();
    const movementsBefore = await prisma.inventoryTransaction.count({
      where: { tenant_id: tenantId },
    });
    const reservationsBefore = await prisma.partsReservation.count({
      where: { tenant_id: tenantId },
    });

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'Ölwechsel',
            description: 'Ölwechsel',
            qty: 1.5,
            unitPrice: 96.33,
          },
          {
            type: 'PART',
            itemNo: 'Dichtring',
            description: 'Dichtring',
            qty: 1,
            unitPrice: 3,
          },
          {
            type: 'FEE',
            itemNo: 'Entsorgung',
            description: 'Entsorgung',
            qty: 1,
            unitPrice: 8,
          },
        ],
      })
      .expect(200);

    const lines = await prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
      select: {
        type: true,
        catalog_item_id: true,
        labor_operation_id: true,
        part_execution_status: true,
      },
    });
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(line.catalog_item_id).toBeNull();
      expect(line.labor_operation_id).toBeNull();
      expect(line.part_execution_status).toBeNull();
    }
    expect(
      await prisma.inventoryTransaction.count({
        where: { tenant_id: tenantId },
      }),
    ).toBe(movementsBefore);
    expect(
      await prisma.partsReservation.count({ where: { tenant_id: tenantId } }),
    ).toBe(reservationsBefore);
  });

  it('returns 403 for TECH on task status PATCH and parts reservation POST', async () => {
    const isolatedTenant = await createTestTenant(basePrisma, 'aut972-tech');
    try {
      const firebaseUid = `aut972-tech-${Date.now()}`;
      const user = await basePrisma.user.create({
        data: {
          firebaseUid,
          email: `${firebaseUid}@example.com`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId: isolatedTenant.tenantId,
        userId: user.id,
        role: 'TECH',
      });
      const siteId = await runWithTenantContext(
        isolatedTenant.tenantId,
        async () => {
          const site = await basePrisma.site.findFirstOrThrow({
            where: { tenant_id: isolatedTenant.tenantId },
            select: { id: true },
          });
          await basePrisma.siteMembership.create({
            data: {
              tenant_id: isolatedTenant.tenantId,
              user_id: user.id,
              site_id: site.id,
              is_active: true,
            },
          });
          await basePrisma.user.update({
            where: { id: user.id },
            data: { active_site_id: site.id },
          });
          return site.id;
        },
      );
      const techToken = app.get(AuthService).createTestToken({
        sub: firebaseUid,
        email: user.email,
        tenantId: isolatedTenant.tenantId,
        role: 'TECH',
      });
      const techPrisma = createTenantAwarePrisma(
        basePrisma,
        isolatedTenant.tenantId,
      );
      const customer = await techPrisma.customer.create({
        data: {
          tenant_id: isolatedTenant.tenantId,
          first_name: 'Tech',
          last_name: 'Case',
          email: `tech-${Date.now()}@example.com`,
        },
      });
      const vehicle = await techPrisma.vehicle.create({
        data: {
          tenant_id: isolatedTenant.tenantId,
          customer_id: customer.id,
          make: 'VW',
          model: 'Golf',
          year: 2018,
        },
      });
      const order = await techPrisma.workshopOrder.create({
        data: {
          tenant_id: isolatedTenant.tenantId,
          order_number: `AUT972-TECH-${Date.now()}`,
          site_id: siteId,
          customer_id: customer.id,
          vehicle_id: vehicle.id,
          status: 'IN_PROGRESS',
          odometer: 10000,
          fuel_level: 50,
        },
      });
      const task = await techPrisma.workshopTask.create({
        data: {
          tenant_id: isolatedTenant.tenantId,
          workshop_order_id: order.id,
          title: 'TECH blocked task',
          status: 'IN_PROGRESS',
        },
      });
      const line = await techPrisma.workshopTaskLineItem.create({
        data: {
          tenant_id: isolatedTenant.tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: null,
          item_no: 'FREE',
          description: 'Free text',
          quantity: 1,
          unit_price: 5,
        },
      });
      const location = await techPrisma.storageLocation.findFirstOrThrow({
        where: { tenant_id: isolatedTenant.tenantId, site_id: siteId },
        select: { id: true },
      });

      await request(app.getHttpServer())
        .patch(`/api/workshop/orders/${order.id}/tasks/${task.id}`)
        .set('Authorization', `Bearer ${techToken}`)
        .send({ status: 'DONE' })
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/parts-reservations')
        .set('Authorization', `Bearer ${techToken}`)
        .send({
          workshopTaskLineItemId: line.id,
          quantity: 1,
          locationId: location.id,
        })
        .expect(403);
    } finally {
      await cleanupTestTenantGraph(basePrisma, isolatedTenant.tenantId).catch(
        () => undefined,
      );
    }
  });

  async function createRequestedLine(taskId: string) {
    return prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        type: 'PART',
        item_no: 'REQ-FT',
        description: 'Requested wiper blade',
        quantity: 1,
        unit_price: 40,
        part_execution_status: 'REQUESTED',
      },
    });
  }

  it('the parts desk cancels an open free-text request: task finishes, nothing is billed, picked or in demand (AUT-4397)', async () => {
    const { orderId, taskId } = await createOrderWithTask();
    await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        type: 'LABOR',
        item_no: 'LAB-90',
        description: 'Work',
        quantity: 1,
        unit_price: 90,
      },
    });
    const line = await createRequestedLine(taskId);
    const setStatus = (status: 'IN_PROGRESS' | 'DONE') =>
      request(app.getHttpServer())
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status });
    const listedIds = async (url: string, key: string) => {
      const res = await request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      return res.body.data.map((row: Record<string, string>) => row[key]);
    };
    await setStatus('IN_PROGRESS').expect(200);
    await setStatus('DONE').expect(409);
    expect(
      await listedIds('/api/workshop/part-requests', 'lineItemId'),
    ).toContain(line.id);

    await request(app.getHttpServer())
      .post(`/api/workshop/part-requests/${line.id}/cancel`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const cancelled = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: line.id, tenant_id: tenantId },
    });
    expect(cancelled.part_execution_status).toBe('CANCELLED');
    expect(
      await listedIds('/api/workshop/part-requests', 'lineItemId'),
    ).not.toContain(line.id);
    expect(
      await listedIds(
        '/api/parts-requisitions/shortages',
        'workshopTaskLineItemId',
      ),
    ).not.toContain(line.id);
    expect(await listedIds('/api/workshop/pick-list', 'id')).not.toContain(
      orderId,
    );
    await setStatus('DONE').expect(200);
    const invoice = await request(app.getHttpServer())
      .post('/api/invoices/drafts')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ workshopOrderId: orderId })
      .expect(201);
    expect(invoice.body.items).toHaveLength(1);
    expect(JSON.stringify(invoice.body.items)).not.toContain(
      'Requested wiper blade',
    );
  });

  it('an advisor free-text part shows in requests and pick list until excluded; assigning makes it pickable (AUT-4089)', async () => {
    const { orderId, taskId } = await createOrderWithTask();
    const createAdvisorLine = () =>
      prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: taskId,
          type: 'PART',
          item_no: 'MISC-FT',
          description: 'Advisor drive belt',
          quantity: 1,
          unit_price: 40,
        },
      });
    const line = await createAdvisorLine();
    const get = async (url: string) =>
      (
        await request(app.getHttpServer())
          .get(url)
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200)
      ).body.data as Array<Record<string, unknown>>;
    const post = (url: string, body: object) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body);
    const requestRow = async () =>
      (await get('/api/workshop/part-requests')).find(
        (row) => row.lineItemId === line.id,
      );
    const inPickList = async () =>
      (await get('/api/workshop/pick-list?pageSize=100')).some(
        (row) => row.id === orderId,
      );
    const exclusion = `/api/workshop/part-requests/${line.id}/pick-exclusion`;

    expect(await requestRow()).toMatchObject({ source: 'SERVICE_ADVISOR' });
    expect(await inPickList()).toBe(true);

    await post(exclusion, { excluded: 'yes' }).expect(400);
    await post(exclusion, { excluded: true }).expect(200);
    expect(await requestRow()).toBeUndefined();
    expect(await inPickList()).toBe(false);

    await post(exclusion, { excluded: false }).expect(200);
    expect(await requestRow()).toBeDefined();

    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT4089-${Date.now()}`,
        name: 'Drive belt',
        retail_price: 25,
      },
    });
    await post(`/api/workshop/part-requests/${line.id}/assign`, {
      catalogItemId: item.id,
    }).expect(200);
    const assigned = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: line.id, tenant_id: tenantId },
    });
    expect(assigned.part_execution_status).toBe('PENDING_PICK');
    expect(await requestRow()).toBeUndefined();
    expect(await inPickList()).toBe(true);
    await post(exclusion, { excluded: true }).expect(422);
  });

  it.each(['PENDING_PICK', 'STAGED', 'CONSUMED'] as const)(
    'the database check still refuses %s on a part line without an article (AUT-4397)',
    async (status) => {
      const { taskId } = await createOrderWithTask();
      const line = await createRequestedLine(taskId);

      await expect(
        prisma.workshopTaskLineItem.update({
          where: { id: line.id },
          data: { part_execution_status: status },
        }),
      ).rejects.toThrow('workshop_task_line_items_part_status_check');
    },
  );

  it('migration backfill clears legacy free-text PART lines stuck in PENDING_PICK', async () => {
    const dropPartStatusCheck = `ALTER TABLE workshop_task_line_items DROP CONSTRAINT IF EXISTS workshop_task_line_items_part_status_check`;
    const backfillFreeTextPartStatus = `
      UPDATE workshop_task_line_items
      SET part_execution_status = NULL
      WHERE type = 'PART'
        AND catalog_item_id IS NULL
        AND part_execution_status IS NOT NULL`;
    const addPartStatusCheck = `
      ALTER TABLE workshop_task_line_items
      ADD CONSTRAINT workshop_task_line_items_part_status_check
      CHECK (
        (type IN ('LABOR', 'FEE') AND part_execution_status IS NULL)
        OR (type = 'PART' AND catalog_item_id IS NOT NULL AND part_execution_status IS NOT NULL)
        OR (type = 'PART' AND catalog_item_id IS NULL AND part_execution_status IS NULL)
      )`;

    const { taskId } = await createOrderWithTask();
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        type: 'PART',
        item_no: 'LEGACY-PICK',
        description: 'Pre-migration row',
        quantity: 1,
        unit_price: 1,
        part_execution_status: null,
      },
    });

    const [{ definition }] = await prisma.$queryRawUnsafe<
      { definition: string }[]
    >(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'workshop_task_line_items_part_status_check'`,
    );
    await prisma.$executeRawUnsafe(dropPartStatusCheck);
    await prisma.workshopTaskLineItem.update({
      where: { id: line.id },
      data: { part_execution_status: 'PENDING_PICK' },
    });

    try {
      await prisma.$executeRawUnsafe(dropPartStatusCheck);
      const backfilledRows = await prisma.$executeRawUnsafe(
        backfillFreeTextPartStatus,
      );
      await prisma.$executeRawUnsafe(addPartStatusCheck);

      // AUT-988: the backfill must have touched the legacy row; zero rows means it proved nothing.
      expect(backfilledRows).toBeGreaterThan(0);

      const updated = await prisma.workshopTaskLineItem.findFirstOrThrow({
        where: { id: line.id, tenant_id: tenantId },
      });
      expect(updated.part_execution_status).toBeNull();
    } finally {
      // Put back the live check; the historical one above refuses CANCELLED (AUT-4397).
      await prisma.$executeRawUnsafe(dropPartStatusCheck);
      await prisma.$executeRawUnsafe(
        `ALTER TABLE workshop_task_line_items ADD CONSTRAINT workshop_task_line_items_part_status_check ${definition}`,
      );
    }
  });
  // AUT-2706: after "Zeile löschen" the cancelled line may come back in a replace; it must neither fail nor change.
  it('ignores a cancelled line in a replace and keeps it unchanged (AUT-2706)', async () => {
    const { orderId, taskId } = await createOrderWithTask();
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT2706-CAT-${Date.now()}`,
        name: 'Cancelled pad',
        cost_price: 12,
        retail_price: 74,
      },
    });
    const mainSiteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: mainSiteId,
        code: `AUT2706-BIN-${Date.now()}`,
        name: 'Cancel bin',
        type: 'bin',
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: catalogItem.id,
        site_id: mainSiteId,
        location_id: bin.id,
        quantity_on_hand: 14,
      },
    });
    const replace = (
      expectedLineItemsVersion: number,
      items: Array<Record<string, unknown>>,
    ) =>
      request(app.getHttpServer())
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ expectedLineItemsVersion, items });
    const versionOf = (body: {
      tasks: Array<{ id: string; lineItemsVersion: number }>;
    }) => body.tasks.find((task) => task.id === taskId)!.lineItemsVersion;
    const labor = (id: string | undefined, qty: number) => ({
      ...(id ? { id } : {}),
      type: 'LABOR',
      itemNo: 'LAB-2706',
      description: 'Work',
      qty,
      unitPrice: 90,
    });

    const created = await replace(0, [
      labor(undefined, 1),
      {
        type: 'PART',
        itemNo: catalogItem.sku,
        description: catalogItem.name,
        qty: 2,
        unitPrice: 74,
        catalogItemId: catalogItem.id,
      },
    ]).expect(200);
    const laborLine = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId, type: 'LABOR' },
    });
    const partLine = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId, type: 'PART' },
    });

    // "Zeile löschen": the part has a reservation, so it is cancelled, not deleted.
    const deleted = await replace(versionOf(created.body), [
      labor(laborLine.id, 1),
    ]).expect(200);
    const cancelled = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: partLine.id },
    });
    expect(cancelled.part_execution_status).toBe('CANCELLED');

    // Client sends the cancelled line with qty 0 and changes another line: no 400, line untouched.
    const withZero = await replace(versionOf(deleted.body), [
      labor(laborLine.id, 3),
      { ...labor(partLine.id, 0), type: 'PART', itemNo: catalogItem.sku },
    ]).expect(200);
    // A cancelled id with qty > 0 does not reactivate it either.
    await replace(versionOf(withZero.body), [
      labor(laborLine.id, 4),
      { ...labor(partLine.id, 5), type: 'PART', itemNo: catalogItem.sku },
    ]).expect(200);

    const after = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: partLine.id },
    });
    expect(after.part_execution_status).toBe('CANCELLED');
    expect(after.quantity.toString()).toBe(cancelled.quantity.toString());
    const laborAfter = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: laborLine.id },
    });
    expect(Number(laborAfter.quantity)).toBe(4);

    // Quantity 0 on a live line is still rejected.
    await replace(versionOf(withZero.body) + 1, [
      labor(laborLine.id, 0),
    ]).expect(400);
  });
});
