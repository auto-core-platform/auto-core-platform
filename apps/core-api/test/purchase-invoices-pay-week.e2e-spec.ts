import { INestApplication } from '@nestjs/common';
import { PurchaseInvoiceStatus } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const BILLS = '/api/purchase-invoices';

/** Calendar day in Europe/Vienna shifted by `offset` days, as stored: UTC midnight. */
const day = (offset: number) =>
  new Date(
    Date.parse(`${viennaIsoDay(new Date())}T00:00:00.000Z`) +
      offset * 86_400_000,
  );

describe('Purchase invoices "pay this week" (AUT-2768 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let bearer: string;
  let scopeContext: string;

  async function seed(owner: TestTenantResult, accountNumber: string) {
    const prisma = createTenantAwarePrisma(basePrisma, owner.tenantId);
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: owner.tenantId,
        name: 'Week Vendor',
        email: `pi-week-${accountNumber}-${Date.now()}@example.com`,
        account_number: accountNumber,
      },
    });
    const bill = (
      number: string,
      due: number,
      skonto?: number,
      status: PurchaseInvoiceStatus = PurchaseInvoiceStatus.POSTED,
    ) => ({
      tenant_id: owner.tenantId,
      vendor_id: vendor.id,
      vendor_invoice_number: `${accountNumber}-${number}`,
      status,
      invoice_date: day(-30),
      due_date: day(due),
      skonto_deadline: skonto === undefined ? null : day(skonto),
      total_amount: 100,
    });
    await prisma.purchaseInvoice.createMany({
      data: [
        bill('due-and-skonto', 6, 2),
        bill('overdue', -3, -10),
        bill('due-day7', 7),
        bill('skonto-only', 30, 4),
        bill('due-today', 0),
        bill('later', 8, 8),
        bill('expired-skonto', 30, -1),
        bill('draft', -3, undefined, PurchaseInvoiceStatus.DRAFT),
      ],
    });
  }

  const get = (query: string) =>
    request(app.getHttpServer())
      .get(`${BILLS}?${query}`)
      .set('Authorization', bearer);

  const numbers = (body: { data: Array<{ vendor_invoice_number: string }> }) =>
    body.data.map((row) => row.vendor_invoice_number.replace('W1-', ''));

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'pi-week');
    otherTenant = await createTestTenant(basePrisma, 'pi-week-other');
    await seed(tenant, 'W1');
    await seed(otherTenant, 'W2');
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant, {
      auth_time: 1_700_000_000,
    })}`;
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, otherTenant.tenantId),
      otherTenant.tenantId,
    );
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, tenant.tenantId),
      tenant.tenantId,
    );
    await teardownTestApp(app, basePrisma);
  });

  it('WHEN pay_week is asked THEN it is the union of the three filters, each bill once, by next pay date, own tenant only', async () => {
    const union = new Set<string>();
    for (const due of ['overdue', 'due_soon', 'skonto']) {
      const single = await get(`status=POSTED&due=${due}`).expect(200);
      numbers(single.body).forEach((number) => union.add(number));
    }

    const week = await get('status=POSTED&due=pay_week').expect(200);

    expect(numbers(week.body)).toEqual([
      'overdue',
      'due-today',
      'due-and-skonto',
      'skonto-only',
      'due-day7',
    ]);
    expect(new Set(numbers(week.body))).toEqual(union);
    expect(week.body.meta.total).toBe(5);
  });

  it('WHEN pay_week is paged THEN the order continues across pages', async () => {
    const second = await get('due=pay_week&page=2&pageSize=2').expect(200);
    expect(numbers(second.body)).toEqual(['due-and-skonto', 'skonto-only']);
    expect(second.body.meta.pageCount).toBe(3);
  });

  it('WHEN pay_week is combined with a search THEN both narrow the list', async () => {
    const found = await get('due=pay_week&search=skonto').expect(200);
    expect(numbers(found.body)).toEqual(['due-and-skonto', 'skonto-only']);
  });

  it('WHEN nothing matches THEN the list is empty', async () => {
    const none = await get('due=pay_week&search=nothing-here').expect(200);
    expect(none.body.data).toEqual([]);
    expect(none.body.meta.total).toBe(0);
  });

  it('WHEN the cursor list is asked for pay_week in date order THEN it is refused, since no keyset can express it', async () => {
    await get('pagination=cursor&due=pay_week')
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(400);
  });
});
