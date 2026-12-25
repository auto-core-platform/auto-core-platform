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

describe('Parts price groups (e2e, AUT-4354)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let admin: string;
  let sales: string;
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
      expect.objectContaining({ file: 'customers', reason: 'UNKNOWN_CUSTOMER' }),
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

  it('refuses import and group changes to non-admins', async () => {
    await upload(sales, false, FILES).expect(403);
    await api()
      .post('/api/parts-price-groups')
      .set('Authorization', sales)
      .send({ code: 'X', name: 'X' })
      .expect(403);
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
