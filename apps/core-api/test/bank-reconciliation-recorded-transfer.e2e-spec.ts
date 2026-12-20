import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Bank reconciliation: manually recorded transfer (AUT-2913, e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let sales: string;
  const path = (id: string) => `/api/bank-reconciliation/transactions/${id}`;

  beforeAll(async () => {
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile())
      .createNestApplication()
      .setGlobalPrefix('api')
      .useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'bank-recorded');
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    fixture = await bankFixture(prisma, tenant.tenantId);
    admin = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    sales = await createMemberBearer(
      base,
      app.get(AuthService),
      tenant,
      'SALES',
    );
    await fixture.enable(true);
  });

  afterAll(async () => teardownTestApp(app, base));

  const record = (invoiceId: string, amount: string) =>
    request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/transfer-payments`)
      .set('Authorization', admin)
      .send({
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount,
        reference: 'Überweisung',
      })
      .expect((res) => expect(res.status).toBeLessThan(300));

  const suggestions = (id: string) =>
    request(app.getHttpServer())
      .get(`${path(id)}/suggestions`)
      .set('Authorization', admin);

  const link = (id: string, paymentId: string, header = admin, version = 1) =>
    request(app.getHttpServer())
      .post(`${path(id)}/link-payment`)
      .set('Authorization', header)
      .send({ expectedVersion: version, paymentId });

  const confirm = (id: string, invoiceId: string, extra = {}) =>
    request(app.getHttpServer())
      .post(`${path(id)}/confirm`)
      .set('Authorization', admin)
      .send({ expectedVersion: 1, invoiceId, ...extra });

  const payments = (invoiceId: string) =>
    prisma.payment.findMany({
      where: { ...fixture.ownership, invoice_id: invoiceId },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        status: true,
        amount: true,
        bank_transaction_id: true,
      },
    });

  it('offers the recorded transfer, links it without booking again and unlinks only the connection', async () => {
    const invoice = await fixture.invoice('RE-LINK-FULL');
    const transfer = await fixture.transfer('RE-LINK-FULL');
    await record(invoice.id, '120.00');
    const [recorded] = await payments(invoice.id);

    const offered = await suggestions(transfer.id).expect(200);
    expect(offered.body.recordedTransfers).toEqual([
      expect.objectContaining({
        paymentId: recorded.id,
        invoiceNumber: 'RE-LINK-FULL',
        amount: '120.00',
        transferDate: viennaToday(),
      }),
    ]);

    const linked = await link(transfer.id, recorded.id).expect(200);
    expect(linked.body).toMatchObject({
      status: 'MATCHED',
      unallocatedAmount: '0.00',
    });
    expect(await payments(invoice.id)).toEqual([
      expect.objectContaining({
        id: recorded.id,
        status: 'SETTLED',
        bank_transaction_id: transfer.id,
      }),
    ]);
    expect(
      (
        await prisma.invoice.findFirstOrThrow({
          where: { ...fixture.ownership, id: invoice.id },
        })
      ).status,
    ).toBe('PAID');

    const undone = await request(app.getHttpServer())
      .post(`${path(transfer.id)}/undo`)
      .set('Authorization', admin)
      .send({ expectedVersion: linked.body.version })
      .expect(200);
    expect(undone.body.status).toBe('UNMATCHED');
    expect(await payments(invoice.id)).toEqual([
      expect.objectContaining({
        id: recorded.id,
        status: 'SETTLED',
        bank_transaction_id: null,
      }),
    ]);
    expect(
      (
        await prisma.invoice.findFirstOrThrow({
          where: { ...fixture.ownership, id: invoice.id },
        })
      ).status,
    ).toBe('PAID');
  });

  it('asks for a deliberate decision before a second payment of the same amount', async () => {
    const invoice = await fixture.invoice('RE-LINK-PART', 300);
    const transfer = await fixture.transfer('RE-LINK-PART', 100);
    await record(invoice.id, '100.00');

    const refused = await confirm(transfer.id, invoice.id).expect(409);
    expect(refused.body.code).toBe('BANK_DUPLICATE_MANUAL_PAYMENT');
    expect(await payments(invoice.id)).toHaveLength(1);

    await confirm(transfer.id, invoice.id, {
      acknowledgeRecordedTransfer: true,
    }).expect(200);
    expect(await payments(invoice.id)).toHaveLength(2);
  });

  it('does not offer a recorded transfer of another amount and refuses to link it', async () => {
    const invoice = await fixture.invoice('RE-LINK-OTHER', 300);
    const transfer = await fixture.transfer('RE-LINK-OTHER', 100);
    await record(invoice.id, '50.00');
    const [recorded] = await payments(invoice.id);

    const offered = await suggestions(transfer.id).expect(200);
    expect(offered.body.recordedTransfers).toEqual([]);
    await link(transfer.id, recorded.id).expect(409);
    expect((await payments(invoice.id))[0].bank_transaction_id).toBeNull();
  });

  it('keeps the link route closed for roles without bank access', async () => {
    const invoice = await fixture.invoice('RE-LINK-ROLE');
    const transfer = await fixture.transfer('RE-LINK-ROLE');
    await record(invoice.id, '120.00');
    const [recorded] = await payments(invoice.id);
    await link(transfer.id, recorded.id, sales).expect(403);
    expect((await payments(invoice.id))[0].bank_transaction_id).toBeNull();
  });
});
