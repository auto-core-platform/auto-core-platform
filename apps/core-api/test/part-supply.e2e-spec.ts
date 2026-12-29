import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { siteDayDate } from '../src/common/i18n/vienna-date-time.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  activateTestSite,
  createRoleBearer,
  teardownTestSuite,
} from './helpers/role-session.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

const DAY = 86_400_000;

/** AUT-3297: supplier, purchase order and delivery day on the order the advisor works in. */
describe('Part supply on work orders and sales orders (AUT-3297, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let token: string;
  let otherToken: string;
  let siteId: string;
  let workshopOrderId: string;
  let workshopLineId: string;
  let salesOrderId: string;
  let salesLineId: string;

  const today = siteDayDate(new Date());
  const inDays = (days: number) => new Date(today.getTime() + days * DAY);
  const isoDay = (date: Date) => date.toISOString().slice(0, 10);
  const get = (path: string, bearer = token) =>
    request(app.getHttpServer())
      .get(`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  async function seed() {
    const db = createTenantAwarePrisma(prisma, tenant.tenantId);
    const tenant_id = tenant.tenantId;
    const item = await db.catalogItem.create({
      data: {
        tenant_id,
        sku: 'LF-3297',
        name: 'Luftfilter',
        cost_price: 8,
        retail_price: 20,
      },
    });
    const vendor = await db.vendor.create({
      data: { tenant_id, name: 'Hella', account_number: 'H3297' },
    });
    const customer = await db.customer.create({
      data: {
        tenant_id,
        type: 'PRIVATE',
        first_name: 'Erika',
        last_name: 'Musterfrau',
      },
    });
    const vehicle = await db.vehicle.create({
      data: {
        tenant_id,
        vin: 'WVWZZZ3297AUT0001',
        plate: 'W-3297A',
        make: 'VW',
        model: 'Golf',
        year: 2020,
      },
    });
    const order = await db.workshopOrder.create({
      data: {
        tenant_id,
        site_id: siteId,
        order_number: 'WO-3297',
        status: 'INTAKE',
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        tasks: {
          create: {
            tenant_id,
            title: 'Service',
            line_items: {
              create: {
                tenant_id,
                type: 'PART',
                part_execution_status: 'REQUESTED',
                item_no: 'LF-3297',
                description: 'Luftfilter',
                quantity: 1,
                unit_price: 20,
                catalog_item_id: item.id,
              },
            },
          },
        },
      },
      select: {
        id: true,
        tasks: { select: { line_items: { select: { id: true } } } },
      },
    });
    workshopOrderId = order.id;
    workshopLineId = order.tasks[0].line_items[0].id;
    const sales = await db.salesOrder.create({
      data: {
        tenant_id,
        site_id: siteId,
        order_number: 'SO-3297',
        status: 'CONFIRMED',
        total_amount: 24,
        customer_id: customer.id,
        items: {
          create: {
            tenant_id,
            catalog_item_id: item.id,
            description: 'Luftfilter',
            quantity: 1,
            unit_price: 20,
            tax_rate: 20,
            total: 20,
          },
        },
      },
      select: { id: true, items: { select: { id: true } } },
    });
    salesOrderId = sales.id;
    salesLineId = sales.items[0].id;

    const purchaseOrder = (orderNumber: string, expected: Date | null) =>
      db.purchaseOrder.create({
        data: {
          tenant_id,
          site_id: siteId,
          vendor_id: vendor.id,
          order_number: orderNumber,
          status: 'SENT',
          expected_delivery_date: expected,
        },
      });
    const forJob = await purchaseOrder('PO-JOB', inDays(4));
    const jobItem = await db.purchaseOrderItem.create({
      data: {
        tenant_id,
        purchase_order_id: forJob.id,
        catalog_item_id: item.id,
        quantity: 1,
        unit_cost: 8,
      },
    });
    await db.partsReservation.create({
      data: {
        tenant_id,
        workshop_task_line_item_id: workshopLineId,
        quantity: 1,
        kind: 'ON_HAND',
        purchase_order_item_id: jobItem.id,
      },
    });
    const forCustomer = await purchaseOrder('PO-COUNTER', inDays(-1));
    await db.purchaseOrderItem.create({
      data: {
        tenant_id,
        purchase_order_id: forCustomer.id,
        catalog_item_id: item.id,
        quantity: 1,
        unit_cost: 8,
        sales_order_id: salesOrderId,
        sales_order_item_id: salesLineId,
      },
    });
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut3297');
    other = await createTestTenant(prisma, 'aut3297b');
    const auth = app.get(AuthService);
    token = createTestAuthToken(auth, tenant);
    otherToken = createTestAuthToken(auth, other);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    await activateTestSite(
      prisma,
      other,
      await resolveTestMainSiteId(prisma, other.tenantId),
    );
    await seed();
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, other);
    await teardownTestSuite(app, prisma, tenant);
  });

  it('WHEN a part of a work order is on order THEN supplier, order number and day come without any price', async () => {
    const { body } = await get(
      `/workshop/orders/${workshopOrderId}/part-supply`,
    ).expect(200);

    expect(body).toEqual({
      lines: [
        {
          lineId: workshopLineId,
          transfers: [],
          orders: [
            {
              purchaseOrderId: expect.any(String),
              orderNumber: 'PO-JOB',
              vendorName: 'Hella',
              expectedDate: isoDay(inDays(4)),
              overdue: false,
            },
          ],
        },
      ],
      missingLineIds: [workshopLineId],
      stock: [
        {
          lineId: workshopLineId,
          state: 'MISSING',
          missingQty: 1,
          openTransfers: [],
        },
      ],
    });
  });

  it('WHEN the delivery day of a sales order part has passed THEN it is marked overdue', async () => {
    const { body } = await get(
      `/sales-orders/${salesOrderId}/part-supply`,
    ).expect(200);

    expect(body.lines).toEqual([
      expect.objectContaining({
        lineId: salesLineId,
        orders: [
          expect.objectContaining({
            orderNumber: 'PO-COUNTER',
            overdue: true,
          }),
        ],
      }),
    ]);
  });

  it('WHEN another tenant asks THEN neither order is found', async () => {
    await get(
      `/workshop/orders/${workshopOrderId}/part-supply`,
      otherToken,
    ).expect(404);
    await get(`/sales-orders/${salesOrderId}/part-supply`, otherToken).expect(
      404,
    );
  });

  it.each([
    [TenantMemberRole.SALES, 200],
    [TenantMemberRole.ACCOUNTING, 200],
    [TenantMemberRole.TECH, 403],
  ])('WHEN a %s member asks THEN the answer is %i', async (role, expected) => {
    const bearer = await createRoleBearer(app, prisma, tenant, siteId, role);
    await get(`/workshop/orders/${workshopOrderId}/part-supply`, bearer).expect(
      expected,
    );
    await get(`/sales-orders/${salesOrderId}/part-supply`, bearer).expect(
      expected,
    );
  });
});
