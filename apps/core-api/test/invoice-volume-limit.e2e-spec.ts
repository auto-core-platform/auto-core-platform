import type { INestApplication } from '@nestjs/common';
import { CreditNoteStatus, PaymentMethod, PaymentStatus } from '@prisma/client';
import request from 'supertest';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { mintListScopeContext } from './helpers/list-scope-context.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** Two bind values per invoice in a nested select reach the limit of 32,767 at 16,384 invoices. */
const INVOICES = 16_500;

describe('Receivables and invoice totals of a tenant with many invoices (AUT-4935, e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let token: string;

  beforeAll(async () => {
    app = await createE2eApp();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'aut4935-volume');
    const { tenantId } = tenant;
    token = createTestAuthToken(app.get(AuthService), tenant);
    const prisma = createTenantAwarePrisma(base, tenantId);
    const fixture = await bankFixture(prisma, tenantId);
    const first = await fixture.invoice('RE-VOL-0', 10);
    await prisma.invoice.createMany({
      data: Array.from({ length: INVOICES - 1 }, (_, index) => ({
        ...fixture.ownership,
        site_id: fixture.site.id,
        customer_id: first.customer_id,
        invoice_number: `RE-VOL-${index + 1}`,
        status: 'ISSUED' as const,
        date: fixture.date,
        due_date: fixture.date,
        total_net: 10,
        total_tax: 0,
        total_gross: 10,
      })),
    });
    const common = { ...fixture.ownership, site_id: fixture.site.id };
    await prisma.payment.createMany({
      data: [
        { status: PaymentStatus.SETTLED, amount: 3 },
        { status: PaymentStatus.SETTLED_EXTERNAL, amount: 2 },
        { status: PaymentStatus.PENDING, amount: 1 },
        { status: PaymentStatus.REVERSED, amount: 4 },
      ].map((payment) => ({
        ...common,
        ...payment,
        invoice_id: first.id,
        method: PaymentMethod.CASH,
        currency: 'EUR',
        idempotency_key: `volume:${payment.status}`,
        request_hash: 'volume-hash',
      })),
    });
    await prisma.creditNote.create({
      data: {
        ...common,
        original_invoice_id: first.id,
        status: CreditNoteStatus.FINALIZED,
        date: fixture.date,
        reason: 'Volume fixture',
        total_net: 1,
        total_tax: 0,
        total_gross: 1,
      },
    });
  });

  afterAll(async () => teardownTestApp(app, base));

  const get = (path: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`);

  it('lists the open items with the balance of every invoice', async () => {
    const res = await get(
      '/api/finance/receivables?limit=1&sortField=outstanding&sortDirection=asc',
    ).expect(200);

    expect(res.body.meta.totalCount).toBe(INVOICES);
    // 10 - 3 - 2 paid - 1 credited; pending and reversed payments do not count.
    expect(res.body.data[0]).toMatchObject({
      invoiceNumber: 'RE-VOL-0',
      outstanding: '4.00',
      paymentUnderReview: true,
    });
  });

  it.each(['', '?status=OPEN', '?status=PAID,OPEN', '?search=RE-VOL'])(
    'sums the invoice list for the filter "%s"',
    async (query) => {
      const { scopeContext } = await mintListScopeContext(app, token);
      const res = await get(`/api/sales/invoices/aggregate${query}`)
        .set(SCOPE_CONTEXT_HEADER, scopeContext)
        .expect(200);

      expect(res.body).toMatchObject({
        count: INVOICES,
        total_gross: '165000.00',
        outstanding_amount: '164994.00',
      });
    },
  );
});
