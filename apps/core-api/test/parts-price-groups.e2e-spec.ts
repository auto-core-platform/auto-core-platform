import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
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

describe('Parts price groups (e2e, AUT-4354)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let admin: string;
  let sales: string;
  let tech: string;
  let otherAdmin: string;
  let partId: string;
  let tradeCustomerId: string;
  let privateCustomerId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut4354');
    const other = await createTestTenant(basePrisma, 'aut4354-other');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    admin = `Bearer ${createTestAuthToken(auth, tenant)}`;
    otherAdmin = `Bearer ${createTestAuthToken(auth, other)}`;
    sales = await createMemberBearer(basePrisma, auth, tenant, 'SALES');
    tech = await createMemberBearer(basePrisma, auth, tenant, 'TECH');
    await seedReadySellerAndAccountingProfile(prisma, tenantId);

    const part = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'PAD-1',
        name: 'Brake pad',
        cost_price: 40,
        retail_price: 100,
      },
    });
    partId = part.id;
    const customer = (name: string) =>
      prisma.customer.create({
        data: {
          tenant_id: tenantId,
          type: 'PRIVATE',
          first_name: name,
          last_name: 'Test',
          address_street: 'Werkstattstraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
        },
      });
    tradeCustomerId = (await customer('Trade')).id;
    privateCustomerId = (await customer('Walkin')).id;
    const job = await prisma.importJob.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'CUSTOMER',
        status: 'APPLIED',
        source_system: 'legacy-dms',
        file_name: 'customers.csv',
        file_sha256: 'x'.repeat(64),
        mapping_json: {},
        options_json: {},
        totals_json: {},
      },
    });
    await prisma.externalIdMapping.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'CUSTOMER',
        source_system: 'legacy-dms',
        external_id: 'C-1',
        entity_id: tradeCustomerId,
        first_seen_import_job_id: job.id,
      },
    });
  });

  afterAll(async () => {
    for (const id of [tenantId, otherTenantId]) {
      if (id) await cleanupTestTenantGraph(basePrisma, id);
    }
    await teardownTestApp(app, basePrisma);
  });

  const api = () => request(app.getHttpServer());

  function upload(
    token: string,
    apply: boolean,
    files: Record<string, string>,
  ) {
    const call = api()
      .post(`/api/parts-price-import?apply=${apply}`)
      .set('Authorization', token);
    for (const [name, content] of Object.entries(files)) {
      void call.attach(name, Buffer.from(content), `${name}.csv`);
    }
    return call;
  }

  const FILES = {
    parts_price_groups: 'external_id;code;name\ng1;TRADE;Trade',
    parts_price_rules:
      'group_external_id;sequence;name;basis;discount_percent\ng1;10;Trade 20;SALES_PRICE;20',
    customers: 'external_id;parts_price_group_code\nC-1;TRADE',
  };

  const resolve = (token: string, customerId: string) =>
    api()
      .post('/api/parts-prices/resolve')
      .set('Authorization', token)
      .send({ customer_id: customerId, part_ids: [partId] });

  it('previews without writing, then applies groups, rules and the customer assignment', async () => {
    const preview = await upload(admin, false, FILES).expect(201);
    expect(preview.body).toMatchObject({
      applied: false,
      errors: [],
      counts: { groups: 1, rules: 1, customers: 1 },
      customers_per_group: [{ group_code: 'trade', customer_count: 1 }],
    });
    expect(await prisma.partsPriceGroup.count()).toBe(0);

    const applied = await upload(admin, true, FILES).expect(201);
    expect(applied.body.applied).toBe(true);
    // A second run of the same files changes nothing and adds nothing.
    await upload(admin, true, FILES).expect(201);
    expect(await prisma.partsPriceGroup.count()).toBe(1);
    expect(await prisma.partsPriceRule.count()).toBe(1);
  });

  it('writes nothing when one row fails', async () => {
    const response = await upload(admin, true, {
      parts_groups: 'code;name\nBRAKE;Brakes',
      customers: 'external_id;parts_price_group_code\nC-404;TRADE',
    }).expect(201);

    expect(response.body.applied).toBe(false);
    expect(response.body.errors).toEqual([
      expect.objectContaining({
        file: 'customers',
        reason: 'UNKNOWN_CUSTOMER',
      }),
    ]);
    expect(await prisma.partsGroup.count()).toBe(0);
  });

  it('prices the part by the customer group and leaves others at the sales price', async () => {
    const trade = await resolve(admin, tradeCustomerId).expect(200);
    expect(trade.body.items[0]).toMatchObject({
      price_source: 'GROUP_RULE',
      price_group_code: 'TRADE',
      discount_percent: '20',
      below_cost: false,
    });
    const walkIn = await resolve(admin, privateCustomerId).expect(200);
    expect(walkIn.body.items[0]).toMatchObject({
      price_source: 'COMMON_PRICE',
      price_group_code: null,
    });
  });

  const asAdmin = {
    post: (path: string, body: object = {}) =>
      api().post(`/api/${path}`).set('Authorization', admin).send(body),
    patch: (path: string, body: object) =>
      api().patch(`/api/${path}`).set('Authorization', admin).send(body),
    get: (path: string) =>
      api().get(`/api/${path}`).set('Authorization', admin),
  };

  /** The group line of one brake pad: 100.00 less the group's 20 %. */
  const STORED = {
    price_source: 'GROUP_RULE',
    price_group_code: 'TRADE',
    price_rule_name: 'Trade 20',
  };
  const sentLine = { quantity: 1, unit_price: 100, price_source: 'GROUP_RULE' };

  it('stores the group price on a sales order and its invoice draft', async () => {
    const order = await asAdmin
      .post('sales-orders', {
        customer_id: tradeCustomerId,
        items: [
          { ...sentLine, catalog_item_id: partId, description: 'Brake pad' },
        ],
      })
      .expect(201);
    const item = await prisma.salesOrderItem.findFirstOrThrow({
      where: { sales_order_id: order.body.id },
    });
    expect(item).toMatchObject(STORED);
    expect(Number(item.unit_price)).toBe(100);
    expect(Number(item.line_discount_value)).toBe(20);

    await asAdmin
      .post(`sales-orders/${order.body.id as string}/create-invoice`)
      .expect(201);
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { sales_order_id: order.body.id },
      include: { items: true },
    });
    expect(invoice.items[0]).toMatchObject(STORED);
    expect(Number(invoice.total_net)).toBe(80);
  });

  it('gives a workshop line and its estimate the same price', async () => {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-PG-${randomUUID()}`,
        customer_id: tradeCustomerId,
      },
    });
    const order = await asAdmin
      .post('workshop/orders', {
        customerId: tradeCustomerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await asAdmin
      .post(`workshop/orders/${orderId}/tasks`, { title: 'Brakes' })
      .expect(201);
    const saved = await asAdmin
      .patch(
        `workshop/orders/${orderId}/tasks/${task.body.id as string}/line-items`,
        {
          expectedLineItemsVersion: 0,
          items: [
            {
              type: 'PART',
              itemNo: 'PAD-1',
              description: 'Brake pad',
              qty: 1,
              unitPrice: 100,
              catalogItemId: partId,
              priceSource: 'GROUP_RULE',
            },
          ],
        },
      )
      .expect(200);
    expect(saved.body.tasks[0].lineItems[0]).toMatchObject({
      unitPrice: 100,
      lineDiscountPercent: 20,
      priceSource: 'GROUP_RULE',
      priceGroupCode: 'TRADE',
      priceRuleName: 'Trade 20',
    });

    const estimate = await asAdmin
      .post(`workshop/orders/${orderId}/estimates`)
      .expect(201);
    const version = await asAdmin
      .get(`workshop/estimates/${estimate.body.versions[0].id as string}`)
      .expect(200);
    expect(version.body.draft_preview.totals.total_net).toBe('80.00');
  });

  it('starts a new customer with the default group and lets it be changed and cleared', async () => {
    const group = await prisma.partsPriceGroup.findFirstOrThrow({
      where: { code: { equals: 'TRADE', mode: 'insensitive' } },
    });
    await asAdmin
      .patch(`parts-price-groups/${group.id}`, { is_default: true })
      .expect(200);
    const created = await asAdmin
      .post('customers', {
        type: 'PRIVATE',
        first_name: 'New',
        last_name: 'Test',
      })
      .expect(201);
    expect(created.body.parts_price_group_id).toBe(group.id);

    const other = await asAdmin
      .post('parts-price-groups', { code: 'FLEET', name: 'Fleet' })
      .expect(201);
    for (const next of [other.body.id as string, null]) {
      const updated = await asAdmin
        .patch(`customers/${created.body.id as string}`, {
          parts_price_group_id: next,
        })
        .expect(200);
      expect(updated.body.parts_price_group_id).toBe(next);
    }
  });

  const ID = '00000000-0000-4000-8000-000000000000';
  const WRITES = [
    ['post', 'parts-price-groups'],
    ['patch', `parts-price-groups/${ID}`],
    ['post', 'parts-groups'],
    ['patch', `parts-groups/${ID}`],
    ['post', 'parts-price-lists'],
    ['patch', `parts-price-lists/${ID}`],
  ] as const;
  const READS = [
    ['post', 'parts-prices/resolve'],
    ['post', 'parts-price-groups/preview'],
    ['get', 'parts-price-groups'],
    ['get', 'parts-groups'],
    ['get', 'parts-price-lists'],
  ] as const;

  it.each(WRITES)(
    'refuses %s %s to sales and mechanics',
    async (method, path) => {
      for (const token of [sales, tech]) {
        const res = await api()
          [method](`/api/${path}`)
          .set('Authorization', token)
          .send({ code: 'X', name: 'X' })
          .expect(403);
        expect(res.body.code).toBe('FORBIDDEN_PERMISSION');
      }
    },
  );

  it.each(READS)('refuses %s %s to mechanics', async (method, path) => {
    const res = await api()
      [method](`/api/${path}`)
      .set('Authorization', tech)
      .expect(403);
    expect(res.body.code).toBe('FORBIDDEN_PERMISSION');
  });

  it('refuses the import to non-admins', async () => {
    await upload(sales, false, FILES).expect(403);
  });

  it('shows another tenant neither the groups nor the part price', async () => {
    const groups = await api()
      .get('/api/parts-price-groups')
      .set('Authorization', otherAdmin)
      .expect(200);
    expect(groups.body).toEqual([]);
    const prices = await resolve(otherAdmin, tradeCustomerId).expect(200);
    expect(prices.body.items).toEqual([]);
  });
});
