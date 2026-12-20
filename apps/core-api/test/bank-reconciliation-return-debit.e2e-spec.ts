import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Bank reconciliation return debit (AUT-2912, e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let tech: string;
  let tenantId: string;
  const path = (id: string) => `/api/bank-reconciliation/transactions/${id}`;

  beforeAll(async () => {
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile())
      .createNestApplication()
      .setGlobalPrefix('api')
      .useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'bank-return-debit');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    fixture = await bankFixture(prisma, tenant.tenantId);
    admin = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    tech = await createMemberBearer(base, app.get(AuthService), tenant, 'TECH');
    await fixture.enable(true);
  });

  afterAll(async () => teardownTestApp(app, base));

  /** A matched credit for the invoice plus the bank's return debit of the same amount. */
  async function paidAndReturned(number: string, amount = 120) {
    const invoice = await fixture.invoice(number, amount);
    const credit = await fixture.transfer(`Payment ${number}`, amount);
    await request(app.getHttpServer())
      .post(`${path(credit.id)}/confirm`)
      .set('Authorization', admin)
      .send({ invoiceId: invoice.id, transactionVersion: 1 })
      .expect(200);
    const statement = await prisma.bankStatementImport.findFirstOrThrow({
      where: { ...fixture.ownership },
    });
    const debit = await prisma.bankTransaction.create({
      data: {
        ...fixture.ownership,
        import_id: statement.id,
        receiving_iban: fixture.receivingIban,
        booking_date: fixture.date,
        amount,
        currency: 'EUR',
        is_credit: false,
        is_return_debit: true,
        bank_ref: `RETURN-${number}`,
        reference_text: `RUECKLASTSCHRIFT ${number} mangels Deckung`,
      },
    });
    return { invoice, credit, debit };
  }

  const returnSuggestions = (id: string, header = admin) =>
    request(app.getHttpServer())
      .get(`${path(id)}/return-suggestions`)
      .set('Authorization', header);

  const confirmReturn = (
    id: string,
    originalTransactionId: string,
    expectedVersion = 1,
    header = admin,
  ) =>
    request(app.getHttpServer())
      .post(`${path(id)}/confirm-return`)
      .set('Authorization', header)
      .send({ originalTransactionId, expectedVersion });

  it('suggests the original payment by invoice reference and amount', async () => {
    const { credit, debit } = await paidAndReturned('RE-RET-SUGGEST');
    await fixture.transfer('Other payment', 120);
    const response = await returnSuggestions(debit.id).expect(200);
    expect(response.body.data[0]).toMatchObject({
      transactionId: credit.id,
      amount: '120.00',
      invoiceNumbers: ['RE-RET-SUGGEST'],
      reasons: expect.arrayContaining(['INVOICE_REFERENCE', 'SAME_AMOUNT']),
    });
  });

  it('reopens the invoice and settles both transactions on confirm', async () => {
    const { invoice, credit, debit } = await paidAndReturned('RE-RET-CONFIRM');
    expect(
      (await prisma.invoice.findFirstOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe('PAID');

    const response = await confirmReturn(debit.id, credit.id).expect(200);
    expect(response.body).toMatchObject({ id: debit.id, status: 'MATCHED' });

    const reopened = await prisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
      select: { status: true, payments: { select: { status: true } } },
    });
    expect(reopened.status).toBe('ISSUED');
    expect(reopened.payments.map(({ status }) => status)).toEqual(['REVERSED']);

    const settledDebit = await prisma.bankTransaction.findFirstOrThrow({
      where: { ...fixture.ownership, id: debit.id },
    });
    expect(settledDebit).toMatchObject({
      status: 'MATCHED',
      returns_transaction_id: credit.id,
      has_open_remainder: false,
    });
    const settledCredit = await prisma.bankTransaction.findFirstOrThrow({
      where: { ...fixture.ownership, id: credit.id },
    });
    expect(settledCredit.status).toBe('IGNORED');

    const history = await prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: 'BankTransaction',
        entity_id: { in: [debit.id, credit.id] },
      },
      select: { entity_id: true, after: true },
    });
    expect(history.map(({ entity_id }) => entity_id)).toEqual(
      expect.arrayContaining([debit.id, credit.id]),
    );
    expect(
      history.some(
        ({ after }) =>
          (after as { event?: string }).event ===
          'bank_reconciliation.return_debit_confirm',
      ),
    ).toBe(true);

    const open = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/transactions?status=UNMATCHED&limit=50')
      .set('Authorization', admin)
      .expect(200);
    const openIds = open.body.data.map(({ id }: { id: string }) => id);
    expect(openIds).not.toContain(debit.id);
    expect(openIds).not.toContain(credit.id);
  });

  it('refuses a stale version and a credit of another amount', async () => {
    const { credit, debit } = await paidAndReturned('RE-RET-STALE');
    await confirmReturn(debit.id, credit.id, 7).expect(409);
    const other = await fixture.transfer('Other amount', 55);
    await confirmReturn(debit.id, other.id).expect(409);
    const unchanged = await prisma.bankTransaction.findFirstOrThrow({
      where: { ...fixture.ownership, id: debit.id },
    });
    expect(unchanged.status).toBe('UNMATCHED');
  });

  it('does not offer suggestions for an ordinary transaction', async () => {
    const credit = await fixture.transfer('Plain credit', 120);
    const response = await returnSuggestions(credit.id).expect(200);
    expect(response.body.data).toEqual([]);
  });

  it('refuses roles without bank access (403)', async () => {
    const { credit, debit } = await paidAndReturned('RE-RET-ROLE');
    await returnSuggestions(debit.id, tech).expect(403);
    await confirmReturn(debit.id, credit.id, 1, tech).expect(403);
  });
});
