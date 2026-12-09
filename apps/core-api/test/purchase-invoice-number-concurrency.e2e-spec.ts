import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from './../src/common/index.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

// AUT-1540: ER-YYYY-NNNN is unique and gapless per tenant when bills are posted in parallel.
describe('PurchaseInvoice numbering concurrency (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let bearer: string;
  let vendorId: string;
  let counter = 0;

  async function draftBill(withLine: boolean) {
    counter += 1;
    return prisma.purchaseInvoice.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        vendor_invoice_number: 'SAME-VENDOR-NO',
        status: 'DRAFT',
        invoice_date: new Date(),
        due_date: new Date(),
        total_amount: 12,
        ...(withLine
          ? {
              lines: {
                create: {
                  tenant_id: tenantId,
                  description: `Line ${counter}`,
                  quantity: 1,
                  unit_price: 10,
                  tax_rate: 20,
                  line_total: 12,
                },
              },
            }
          : {}),
      },
    });
  }

  const post = (id: string) =>
    request(app.getHttpServer())
      .patch(`/purchase-invoices/${id}/post`)
      .set('Authorization', `Bearer ${bearer}`);

  const sequenceRows = () =>
    prisma.purchaseInvoiceSequence.findMany({
      where: { tenant_id: tenantId },
      select: { year: true, current: true },
    });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get(PrismaService);

    const tenant = await createTestTenant(basePrisma);
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    bearer = createTestAuthToken(app.get(AuthService), tenant);
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Numbering Vendor',
        email: `numbering-vendor-${Date.now()}@example.com`,
        account_number: 'NUM123',
      },
    });
    vendorId = vendor.id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('assigns unique and gapless ER numbers when 20 drafts are posted in parallel', async () => {
    const count = 20;
    const drafts = await Promise.all(
      Array.from({ length: count }, () => draftBill(true)),
    );

    const responses = await Promise.all(drafts.map(({ id }) => post(id)));
    expect(responses.map((res) => res.status)).toEqual(Array(count).fill(200));

    const posted = await prisma.purchaseInvoice.findMany({
      where: { id: { in: drafts.map(({ id }) => id) } },
      select: { invoice_number: true, status: true },
    });
    expect(posted.every((row) => row.status === 'POSTED')).toBe(true);

    const numbers = posted.map((row) => row.invoice_number as string);
    expect(new Set(numbers).size).toBe(count);
    const match = /^ER-(\d{4})-(\d{4})$/;
    numbers.forEach((num) => expect(num).toMatch(match));
    const year = Number(match.exec(numbers[0])?.[1]);
    expect(numbers.every((num) => Number(match.exec(num)?.[1]) === year)).toBe(
      true,
    );
    const suffixes = numbers
      .map((num) => Number(match.exec(num)?.[2]))
      .sort((a, b) => a - b);
    expect(suffixes).toEqual(Array.from({ length: count }, (_, i) => i + 1));
    expect(await sequenceRows()).toEqual([{ year, current: count }]);
  });

  it('does not consume a number when posting fails, and the next post continues gapless', async () => {
    const before = await sequenceRows();
    expect(before).toHaveLength(1);
    const empty = await draftBill(false);

    await post(empty.id).expect(400);

    expect(await sequenceRows()).toEqual(before);
    const unchanged = await prisma.purchaseInvoice.findFirst({
      where: { id: empty.id },
      select: { status: true, invoice_number: true },
    });
    expect(unchanged).toEqual({ status: 'DRAFT', invoice_number: null });

    const next = await draftBill(true);
    await post(next.id).expect(200);
    const row = await prisma.purchaseInvoice.findFirst({
      where: { id: next.id },
      select: { invoice_number: true },
    });
    expect(row?.invoice_number).toMatch(
      new RegExp(
        `^ER-${before[0].year}-${String(before[0].current + 1).padStart(4, '0')}$`,
      ),
    );
  });

  it('gives one number to a bill that is posted twice in parallel and consumes the counter once', async () => {
    const before = await sequenceRows();
    const draft = await draftBill(true);

    const responses = await Promise.all([post(draft.id), post(draft.id)]);

    expect(responses.map((res) => res.status).sort()).toEqual([200, 400]);
    const after = await sequenceRows();
    expect(after).toEqual([
      { year: before[0].year, current: before[0].current + 1 },
    ]);
    const row = await prisma.purchaseInvoice.findFirst({
      where: { id: draft.id },
      select: { invoice_number: true, status: true },
    });
    expect(row?.status).toBe('POSTED');
    expect(row?.invoice_number).toMatch(
      new RegExp(
        `^ER-${after[0].year}-${String(after[0].current).padStart(4, '0')}$`,
      ),
    );
  });
});
