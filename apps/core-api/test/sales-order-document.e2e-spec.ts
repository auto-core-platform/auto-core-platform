import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import {
  inspectPdf,
  installTypst,
} from '../src/pdf-typst/typst-pdf.spec.support.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createPickBin,
  createStockedPart,
} from './helpers/sales-pick-fixtures.js';
import {
  activateTestSite,
  createRoleBearer,
  runInTestSession,
  teardownTestSuite,
} from './helpers/role-session.js';
import { asBinary } from './support/binary-response.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

const KINDS = ['pick-list', 'delivery-note', 'order-confirmation'];
const NOTE = 'INTERNAL-ONLY remark';

describe('Sales order documents (AUT-3371, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let orderId: string;
  let sellerName: string;
  let customerId: string;

  const get = (path: string, bearer = token) =>
    request(app.getHttpServer())
      .get(`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  const document = (kind: string, bearer = token, id = orderId) =>
    asBinary(get(`/sales-orders/${id}/document/${kind}`, bearer));

  const textOf = async (kind: string) => {
    const res = await document(kind).expect(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toContain(`${kind}-SO-`);
    const { pages } = await inspectPdf(res.body as Buffer);
    return pages.map((page) => page.text).join(' ');
  };

  beforeAll(async () => {
    installTypst();
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut3371');
    token = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    const db = createTenantAwarePrisma(prisma, tenant.tenantId);
    const site = await db.site.findFirstOrThrow({
      where: { id: siteId },
      select: { legal_entity: { select: { name: true } } },
    });
    sellerName = site.legal_entity.name;

    const customer = await db.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Max',
        last_name: 'Mustermann',
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;
    const items: Record<string, unknown>[] = [];
    // Created in the opposite order of the walk: R-12 first, A-01 second.
    for (const code of ['R-12', 'A-01']) {
      const binId = await createPickBin(db, tenant.tenantId, siteId, code);
      const catalogItemId = await createStockedPart({
        tenantPrisma: db,
        tenantId: tenant.tenantId,
        ledger: app.get(LedgerService),
        inSession: (fn) => runInTestSession(tenant, siteId, fn),
        binId,
        skuPrefix: `AUT3371-${code}`,
      });
      items.push({
        catalog_item_id: catalogItemId,
        description: `Part from ${code}`,
        quantity: 2,
        unit_price: 50,
        tax_rate: 20,
      });
    }
    const created = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ customer_id: customer.id, items, notes: NOTE })
      .expect(201);
    orderId = created.body.id as string;
  }, 180_000);

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  it.each(KINDS)(
    'returns the %s as PDF with the company header and without the internal notes',
    async (kind) => {
      const text = await textOf(kind);
      expect(text).toContain(sellerName);
      expect(text).toContain('Mustermann');
      expect(text).not.toContain(NOTE);
    },
  );

  it('lists the pick list by bin and totals the order confirmation', async () => {
    const picks = await textOf('pick-list');
    expect(picks.indexOf('A-01')).toBeGreaterThan(-1);
    expect(picks.indexOf('Part from A-01')).toBeLessThan(
      picks.indexOf('Part from R-12'),
    );
    const confirmation = await textOf('order-confirmation');
    expect(confirmation).toContain('240,00');
  });

  it('names the bin on the pick list of a confirmed order that reserved all of it (AUT-3363)', async () => {
    const db = createTenantAwarePrisma(prisma, tenant.tenantId);
    const binId = await createPickBin(db, tenant.tenantId, siteId, 'B-07');
    const catalogItemId = await createStockedPart({
      tenantPrisma: db,
      tenantId: tenant.tenantId,
      ledger: app.get(LedgerService),
      inSession: (fn) => runInTestSession(tenant, siteId, fn),
      binId,
      skuPrefix: 'AUT3363-RESERVED',
    });
    const created = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        customer_id: customerId,
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Reserved part',
            quantity: 5,
            unit_price: 50,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/sales-orders/${created.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);

    const res = await document(
      'pick-list',
      token,
      created.body.id as string,
    ).expect(200);
    const { pages } = await inspectPdf(res.body as Buffer);

    expect(pages.map((page) => page.text).join(' ')).toContain('B-07');
  });

  it('prints the numbered delivery note after the handover, and no other document (AUT-4530)', async () => {
    const db = createTenantAwarePrisma(prisma, tenant.tenantId);
    const post = (path: string, body: object) =>
      request(app.getHttpServer())
        .post(`/api${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    await prisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { counter_collective_billing_enabled: true },
      select: { id: true },
    });
    const buyer = await db.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'COMPANY',
        company_name: 'Werkstatt Nebenan',
        first_name: '',
        last_name: '',
        counter_collective_billing: true,
      },
      select: { id: true },
    });
    const created = await post('/sales-orders', {
      customer_id: buyer.id,
      items: [
        {
          description: 'Handed over part',
          quantity: 2,
          unit_price: 77,
          tax_rate: 20,
        },
      ],
    }).expect(201);
    const id = created.body.id as string;
    await request(app.getHttpServer())
      .patch(`/api/sales-orders/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    const { body: delivery } = await post(`/sales-orders/${id}/hand-over`, {
      picked_up_by: 'Eva Abholer',
    })
      .set('Idempotency-Key', randomUUID())
      .expect(201);

    const res = await document('delivery-note', token, id).expect(200);
    const { pages } = await inspectPdf(res.body as Buffer);
    const text = pages.map((page) => page.text).join(' ');

    expect(res.headers['content-disposition']).toContain(
      `delivery-note-${delivery.delivery_number}.pdf`,
    );
    expect(text).toContain(delivery.delivery_number);
    expect(text).toContain(created.body.order_number);
    expect(text).toContain('Eva Abholer');
    expect(text).toContain('Handed over part');
    expect(text).not.toMatch(/(77|154)[.,]00/);
    for (const kind of ['pick-list', 'order-confirmation']) {
      const refused = await get(`/sales-orders/${id}/document/${kind}`).expect(
        409,
      );
      expect(refused.body.code).toBe('SALES_ORDER_ALREADY_DELIVERED');
    }
  });

  it('answers 403 for a mechanic and 401 without a session', async () => {
    const tech = await createRoleBearer(
      app,
      prisma,
      tenant,
      siteId,
      TenantMemberRole.TECH,
    );
    await document('pick-list', tech).expect(403);
    await request(app.getHttpServer())
      .get(`/api/sales-orders/${orderId}/document/pick-list`)
      .expect(401);
  });

  it('answers 404 to another tenant', async () => {
    const other = await createTestTenant(prisma, 'aut3371-other');
    try {
      const otherSite = await resolveTestMainSiteId(prisma, other.tenantId);
      await activateTestSite(prisma, other, otherSite);
      const otherToken = createTestAuthToken(app.get(AuthService), other);
      for (const kind of KINDS) {
        await document(kind, otherToken).expect(404);
      }
    } finally {
      await cleanupTestTenantGraph(prisma, other.tenantId);
    }
  });

  it('refuses a cancelled order with 422', async () => {
    await request(app.getHttpServer())
      .post(`/api/sales-orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Customer withdrew' })
      .expect(200);
    const res = await get(
      `/sales-orders/${orderId}/document/delivery-note`,
    ).expect(422);
    expect(res.body.code).toBe('SALES_ORDER_CANCELLED');
  });
});
