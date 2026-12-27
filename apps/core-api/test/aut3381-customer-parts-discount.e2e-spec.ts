import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';

describe('Customer parts discount (e2e, AUT-3381)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let admin: string;
  let sales: string;
  let otherAdmin: string;
  let customerId: string;
  let partIds: string[];

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut3381');
    const other = await createTestTenant(basePrisma, 'aut3381-other');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    admin = `Bearer ${createTestAuthToken(auth, tenant)}`;
    otherAdmin = `Bearer ${createTestAuthToken(auth, other)}`;
    sales = await createMemberBearer(basePrisma, auth, tenant, 'SALES');
    await seedReadySellerAndAccountingProfile(prisma, tenantId);

    partIds = [];
    for (const [sku, price] of [
      ['PAD-1', 100],
      ['OIL-1', 20],
      ['FLT-1', 10.33],
    ] as const) {
      const part = await prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku,
          name: sku,
          cost_price: 1,
          retail_price: price,
        },
      });
      partIds.push(part.id);
    }
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Werkstatt',
        last_name: 'Kunde',
        address_street: 'Werkstattstraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    for (const id of [tenantId, otherTenantId]) {
      if (id) await cleanupTestTenantGraph(basePrisma, id);
    }
    await teardownTestApp(app, basePrisma);
  });

  const api = () => request(app.getHttpServer());
  const setDiscount = (token: string, value: number | null) =>
    api()
      .patch(`/api/customers/${customerId}`)
      .set('Authorization', token)
      .send({ parts_discount_percent: value });
  const stored = async () =>
    Number(
      (await prisma.customer.findFirstOrThrow({ where: { id: customerId } }))
        .parts_discount_percent ?? 0,
    );

  it('refuses the discount to sales on both customer routes', async () => {
    for (const path of ['', '/payment-terms']) {
      await api()
        .patch(`/api/customers/${customerId}${path}`)
        .set('Authorization', sales)
        .send({ parts_discount_percent: 15 })
        .expect(403);
    }
    expect(await stored()).toBe(0);
  });

  it('does not let another tenant set the discount', async () => {
    await setDiscount(otherAdmin, 50).expect(404);
    expect(await stored()).toBe(0);
  });

  it('refuses a discount above 100 percent', async () => {
    await setDiscount(admin, 101).expect(400);
  });

  it('puts 15 % on three new part lines and keeps them when the customer changes later', async () => {
    await setDiscount(admin, 15).expect(200);
    const order = await api()
      .post('/api/sales-orders')
      .set('Authorization', admin)
      .send({
        customer_id: customerId,
        items: partIds.map((id, index) => ({
          catalog_item_id: id,
          description: `Part ${index + 1}`,
          quantity: index === 2 ? 100 : 1,
          unit_price: [100, 20, 10.33][index],
          price_source: 'COMMON_PRICE',
        })),
      })
      .expect(201);
    const orderId = order.body.id as string;

    const lines = () =>
      prisma.salesOrderItem.findMany({
        where: { sales_order_id: orderId },
        orderBy: { position: 'asc' },
      });
    const total = async () =>
      Number(
        (await prisma.salesOrder.findFirstOrThrow({ where: { id: orderId } }))
          .total_amount,
      );
    const before = await lines();
    for (const line of before) {
      expect(line.price_source).toBe('CUSTOMER_DISCOUNT');
      expect(line.line_discount_type).toBe('PERCENTAGE');
      expect(Number(line.line_discount_value)).toBe(15);
    }
    // 100 - 15.00, 20 - 3.00, 1033.00 - 154.95
    expect(before.map((line) => Number(line.total))).toEqual([85, 17, 878.05]);
    const storedTotal = await total();
    expect(storedTotal).toBe(980.05);

    await setDiscount(admin, 30).expect(200);
    // Saving the order again does not reprice stored lines.
    await api()
      .patch(`/api/sales-orders/${orderId}`)
      .set('Authorization', admin)
      .send({
        items: before.map((line) => ({
          id: line.id,
          catalog_item_id: line.catalog_item_id,
          description: line.description,
          quantity: Number(line.quantity),
          unit_price: Number(line.unit_price),
          line_discount_type: 'PERCENTAGE',
          line_discount_value: 15,
        })),
      })
      .expect(200);
    for (const line of await lines()) {
      expect(Number(line.line_discount_value)).toBe(15);
    }
    expect(await total()).toBe(storedTotal);
  });

  it('keeps a discount typed on a line instead of the customer discount', async () => {
    const order = await api()
      .post('/api/sales-orders')
      .set('Authorization', admin)
      .send({
        customer_id: customerId,
        items: [
          {
            catalog_item_id: partIds[0],
            description: 'Pad',
            quantity: 1,
            unit_price: 100,
            price_source: 'MANUAL',
            line_discount_type: 'PERCENTAGE',
            line_discount_value: 5,
          },
        ],
      })
      .expect(201);
    const line = await prisma.salesOrderItem.findFirstOrThrow({
      where: { sales_order_id: order.body.id as string },
    });
    expect(Number(line.line_discount_value)).toBe(5);
    expect(line.price_source).toBe('MANUAL');
  });
});
