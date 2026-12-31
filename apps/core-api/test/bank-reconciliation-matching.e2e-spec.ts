import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import { seedLegacyOpenItemImport } from './support/legacy-import-seed.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';

const candidateIds = (body: { data: { invoiceId: string }[] }) =>
  body.data.map(({ invoiceId }) => invoiceId);

describe('Bank reconciliation matching (e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let sales: string;
  let accounting: string;
  let tenantId: string;
  let tech: string;
  const path = (id: string) => `/api/bank-reconciliation/transactions/${id}`;

  beforeAll(async () => {
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile())
      .createNestApplication()
      .setGlobalPrefix('api')
      .useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'bank-matching');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    fixture = await bankFixture(prisma, tenant.tenantId);
    admin = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    sales = await createMemberBearer(
      base,
      app.get(AuthService),
      tenant,
      'SALES',
    );
    accounting = await createMemberBearer(
      base,
      app.get(AuthService),
      tenant,
      'ACCOUNTING',
    );
    tech = await createMemberBearer(base, app.get(AuthService), tenant, 'TECH');
    // Like an admin, an accounting member sees invoices of the sites they belong to.
    const accountingUser = await base.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-accounting-${tenant.tenantId}` },
      select: { id: true },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: accountingUser.id,
        site_id: fixture.site.id,
      },
    });
    await fixture.enable(true);
  });

  afterAll(async () => teardownTestApp(app, base));

  const listSuggestions = (id: string, header = admin) =>
    request(app.getHttpServer())
      .get(`${path(id)}/suggestions`)
      .set('Authorization', header);

  const confirm = (id: string, invoiceId: string, transactionVersion = 1) =>
    request(app.getHttpServer())
      .post(`${path(id)}/confirm`)
      .set('Authorization', admin)
      .send({ invoiceId, transactionVersion });

  const invoiceState = (id: string) =>
    prisma.invoice.findFirst({
      where: { ...fixture.ownership, id },
      select: { status: true, payments: { select: { status: true } } },
    });

  const getSettlement = (invoiceId: string) =>
    request(app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', admin);

  const undo = (id: string, expectedVersion = 2, allocationId?: string) =>
    request(app.getHttpServer())
      .post(`${path(id)}/undo`)
      .set('Authorization', admin)
      .send({ expectedVersion, allocationId });

  it('ranks an invoice with an explicit reference and exact amount first', async () => {
    await fixture.invoice('RE-RANK-OTHER');
    const invoice = await fixture.invoice('RE-RANK');
    const transfer = await fixture.transfer('Payment RE-RANK');
    const response = await listSuggestions(transfer.id).expect(200);
    expect(response.body.data[0]).toMatchObject({
      invoiceId: invoice.id,
      reasons: expect.arrayContaining([
        { code: 'AMOUNT_EXACT', value: '120.00' },
        { code: 'INVOICE_NO_IN_REFERENCE', value: 'RE-RANK' },
      ]),
    });
  });

  describe('AUT-2937: short numbers, plate and order number', () => {
    const reasonsOf = async (transferId: string, invoiceId: string) => {
      const response = await listSuggestions(transferId).expect(200);
      const hit = response.body.data.find(
        (row: { invoiceId: string }) => row.invoiceId === invoiceId,
      );
      return (hit?.reasons ?? []).map(({ code }: { code: string }) => code);
    };

    it('counts "Rechnung 76" and "Re 76" for one open invoice, not "76" alone, and only "check" for two years', async () => {
      const invoice = await fixture.invoice('RE-2026-0076', 761);
      for (const purpose of ['Rechnung 76', 'Re 76']) {
        const transfer = await fixture.transfer(purpose, 761);
        expect(await reasonsOf(transfer.id, invoice.id)).toContain(
          'INVOICE_NO_IN_REFERENCE',
        );
      }
      const bare = await fixture.transfer('76', 761);
      expect(await reasonsOf(bare.id, invoice.id)).not.toContain(
        'INVOICE_NO_IN_REFERENCE',
      );

      await fixture.invoice('RE-2025-0076', 761);
      const ambiguous = await fixture.transfer('Rechnung 76', 761);
      const codes = await reasonsOf(ambiguous.id, invoice.id);
      expect(codes).toContain('INVOICE_NO_AMBIGUOUS');
      expect(codes).not.toContain('INVOICE_NO_IN_REFERENCE');
    });

    it('scores and finds an invoice by plate, order number and "2026/0035"', async () => {
      const invoice = await fixture.invoice('RE-2026-0035', 351);
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: invoice.customer_id,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          plate: 'W-123UA',
          plate_normalized: 'W123UA',
        },
      });
      const order = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: fixture.site.id,
          order_number: 'WO-2026-0010',
          vehicle_id: vehicle.id,
        },
      });
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: { vehicle_id: vehicle.id, workshop_order_id: order.id },
      });

      const transfer = await fixture.transfer('W 123 UA WO-2026-0010', 351);
      expect(await reasonsOf(transfer.id, invoice.id)).toEqual(
        expect.arrayContaining(['PLATE_IN_REFERENCE', 'ORDER_NO_IN_REFERENCE']),
      );
      for (const q of ['W-123UA', 'WO-2026-0010', '2026/0035']) {
        const found = await request(app.getHttpServer())
          .get(`${path(transfer.id)}/candidates`)
          .query({ q })
          .set('Authorization', admin)
          .expect(200);
        expect(candidateIds(found.body)).toContain(invoice.id);
      }
    });
  });

  it('AUT-2918: names customer and dates, and lists equal scores oldest due date first', async () => {
    const customer = await prisma.customer.create({
      data: {
        tenant_id: fixture.ownership.tenant_id,
        first_name: 'Zita',
        last_name: 'Ordnung',
      },
    });
    const daysFromNow = (days: number) =>
      new Date(fixture.date.getTime() + days * 86_400_000);
    // Ids run against the due dates, so the order cannot come from the id.
    const [newest, oldest, middle] = await Promise.all(
      [
        { prefix: '0', due: 10 },
        { prefix: 'f', due: -60 },
        { prefix: '8', due: -30 },
      ].map(({ prefix, due }) =>
        prisma.invoice.create({
          data: {
            ...fixture.ownership,
            id: prefix + randomUUID().slice(1),
            site_id: fixture.site.id,
            customer_id: customer.id,
            invoice_number: `RE-DUE-${prefix}`,
            status: 'ISSUED',
            date: daysFromNow(due - 14),
            due_date: daysFromNow(due),
            total_gross: 120,
            total_net: 100,
            total_tax: 20,
          },
        }),
      ),
    );
    const viennaDay = (instant: Date) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(
        instant,
      );
    const transfer = await fixture.transfer('Anzahlung', 7.77, {
      name: 'Zita Ordnung',
    });

    const response = await listSuggestions(transfer.id).expect(200);
    expect(
      response.body.data.map((hit: { invoiceId: string }) => hit.invoiceId),
    ).toEqual([oldest.id, middle.id, newest.id]);
    expect(response.body.data[0]).toMatchObject({
      customerName: 'Zita Ordnung',
      invoiceDate: viennaDay(oldest.date),
      dueDate: viennaDay(oldest.due_date),
    });

    const candidates = await request(app.getHttpServer())
      .get(`${path(transfer.id)}/candidates?q=RE-DUE-f`)
      .set('Authorization', admin)
      .expect(200);
    expect(candidates.body.data).toEqual([
      expect.objectContaining({
        invoiceId: oldest.id,
        customerName: 'Zita Ordnung',
        invoiceDate: viennaDay(oldest.date),
        dueDate: viennaDay(oldest.due_date),
      }),
    ]);
  });

  it('orders equally good matches by due date, then invoice number (AUT-2917)', async () => {
    const amount = 3486.72;
    const due = async (number: string, daysEarlier: number, id: string) => {
      const invoice = await fixture.invoice(number, amount, id);
      await prisma.invoice.update({
        where: { ...fixture.ownership, id: invoice.id },
        data: {
          due_date: new Date(fixture.date.getTime() - daysEarlier * 86_400_000),
        },
      });
      return invoice.id;
    };
    // The ids run against the expected order, so sorting by id would fail.
    const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()]
      .sort()
      .reverse();
    const oldest = await due('RE-TIE-0030', 20, first);
    const lowerNumber = await due('RE-TIE-0012', 10, second);
    const higherNumber = await due('RE-TIE-0021', 10, third);
    const transfer = await fixture.transfer('Danke', amount);

    const response = await listSuggestions(transfer.id).expect(200);

    expect(candidateIds(response.body)).toEqual([
      oldest,
      lowerNumber,
      higherNumber,
    ]);
  });

  it('uses the transfer remainder for exact matches and confirm audit evidence', async () => {
    const first = await fixture.invoice('RE-REMAINDER-FIRST', 41);
    const exact = await fixture.invoice('RE-REMAINDER-EXACT', 79);
    const original = await fixture.invoice('RE-REMAINDER-ORIGINAL', 120);
    const transfer = await fixture.transfer(
      'RE-REMAINDER-EXACT RE-REMAINDER-ORIGINAL',
    );
    await confirm(transfer.id, first.id).expect(200);
    const response = await listSuggestions(transfer.id).expect(200);
    expect(response.body.data[0]).toMatchObject({
      invoiceId: exact.id,
      suggestedAmount: '79.00',
      reasons: expect.arrayContaining([
        { code: 'AMOUNT_EXACT', value: '79.00' },
      ]),
    });
    expect(
      response.body.data.find(
        (match: { invoiceId: string }) => match.invoiceId === original.id,
      )?.reasons,
    ).not.toContainEqual({ code: 'AMOUNT_EXACT', value: '120.00' });

    await confirm(transfer.id, exact.id, 2).expect(200);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: {
        tenant_id: fixture.ownership.tenant_id,
        entity_type: 'BankTransaction',
        entity_id: transfer.id,
        after: { path: ['version'], equals: 3 },
      },
    });
    expect(audit.after).toMatchObject({
      version: 3,
      allocations: [
        {
          invoiceId: exact.id,
          evidence: expect.arrayContaining([
            { code: 'AMOUNT_EXACT', value: '79.00' },
          ]),
        },
      ],
    });
  });

  it('lets ACCOUNTING suggest, search, confirm, undo and ignore, and keeps TECH out (AUT-1328)', async () => {
    const number = `RE-ROLE-${randomUUID().slice(0, 8).toUpperCase()}`;
    const invoice = await fixture.invoice(number);
    const transfer = await fixture.transfer(number);
    const withAuth = (req: request.Test, header: string) =>
      req.set('Authorization', header);
    const get = (url: string, header: string) =>
      withAuth(request(app.getHttpServer()).get(url), header);
    const post = (url: string, header: string, body: object) =>
      withAuth(request(app.getHttpServer()).post(url), header).send(body);

    for (const header of [tech, sales]) {
      await get(`${path(transfer.id)}/suggestions`, header).expect(403);
      await get(`${path(transfer.id)}/candidates?q=RE`, header).expect(403);
      await get('/api/bank-reconciliation/transactions', header).expect(403);
      await get('/api/bank-reconciliation/transactions/summary', header).expect(
        403,
      );
      await post(`${path(transfer.id)}/confirm`, header, {
        invoiceId: invoice.id,
        transactionVersion: 1,
      }).expect(403);
    }

    const suggestions = await get(
      `${path(transfer.id)}/suggestions`,
      accounting,
    ).expect(200);
    expect(candidateIds(suggestions.body)).toContain(invoice.id);
    await get(`${path(transfer.id)}/candidates?q=RE-ROLE`, accounting).expect(
      200,
    );
    await get('/api/bank-reconciliation/transactions', accounting).expect(200);
    await get(
      '/api/bank-reconciliation/transactions/summary',
      accounting,
    ).expect(200);

    const confirmed = await post(`${path(transfer.id)}/confirm`, accounting, {
      invoiceId: invoice.id,
      transactionVersion: 1,
    }).expect(200);
    expect(confirmed.body).toMatchObject({ status: 'MATCHED', version: 2 });
    // Invited accounts have no first/last name: the allocation shows the e-mail.
    const accountingEmail = (
      await base.user.findFirstOrThrow({
        where: { firebaseUid: `e2e-accounting-${tenantId}` },
        select: { email: true },
      })
    ).email;
    const matched = await get(
      '/api/bank-reconciliation/transactions?status=MATCHED',
      accounting,
    ).expect(200);
    const matchedRow = matched.body.data.find(
      (row: { id: string }) => row.id === transfer.id,
    );
    expect(matchedRow.allocations[0].confirmed_by_name).toBe(accountingEmail);
    const undone = await post(`${path(transfer.id)}/undo`, accounting, {
      expectedVersion: 2,
    }).expect(200);
    expect(undone.body).toMatchObject({ status: 'UNMATCHED', version: 3 });
    const ignored = await post(`${path(transfer.id)}/ignore`, accounting, {
      expectedVersion: 3,
      reason: 'Unrelated transfer',
    }).expect(200);
    expect(ignored.body).toMatchObject({ status: 'IGNORED', version: 4 });
  });

  it.each(['confirm', 'undo'] as const)(
    'rejects %s in a closed fiscal period without changing the allocation',
    async (operation) => {
      const invoice = await fixture.invoice(
        `RE-FISCAL-${operation}-${randomUUID().slice(0, 8).toUpperCase()}`,
      );
      const transfer = await fixture.transfer(invoice.invoice_number!);
      if (operation === 'undo')
        await confirm(transfer.id, invoice.id).expect(200);
      const state = async () => ({
        invoice: await prisma.invoice.findFirstOrThrow({
          where: { ...fixture.ownership, id: invoice.id },
          select: {
            status: true,
            payments: { select: { id: true, status: true } },
          },
        }),
        transfer: await prisma.bankTransaction.findFirstOrThrow({
          where: { ...fixture.ownership, id: transfer.id },
          select: { status: true, version: true },
        }),
      });
      const previous = await state();
      // An undo is booked today in Vienna, which is already the next UTC day shortly after midnight.
      const lockDate = new Date(viennaIsoDay(new Date()));
      const where = { tenant_id: fixture.ownership.tenant_id };
      await seedTenantLockDate(prisma, where.tenant_id, lockDate);
      try {
        const attempt =
          operation === 'confirm'
            ? confirm(transfer.id, invoice.id)
            : undo(transfer.id);
        const result = await attempt.expect(422);
        expect(result.body.code).toBe(
          operation === 'undo' ? 'BANK_PERIOD_LOCKED' : 'FISCAL_PERIOD_LOCKED',
        );
        expect(result.body.lockDay).toBe(lockDate.toISOString().slice(0, 10));
        expect(await state()).toEqual(previous);
      } finally {
        await seedTenantLockDate(prisma, where.tenant_id, null);
      }
    },
  );

  it('allocates and undoes a payment booked after the lock date on an invoice dated before it (AUT-2907)', async () => {
    const invoice = await fixture.invoice('RE-LOCK-OLD-INVOICE');
    const day = 86_400_000;
    const invoiceDay = new Date(Date.now() - 10 * day);
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { date: invoiceDay, due_date: invoiceDay },
    });
    const transfer = await fixture.transfer('RE-LOCK-OLD-INVOICE');
    const lockDate = new Date(
      new Date(Date.now() - 5 * day).toISOString().slice(0, 10),
    );
    await seedTenantLockDate(prisma, tenantId, lockDate);
    try {
      await confirm(transfer.id, invoice.id).expect(200);
      const undone = await undo(transfer.id).expect(200);
      expect(undone.body).toMatchObject({ status: 'UNMATCHED' });
    } finally {
      await seedTenantLockDate(prisma, tenantId, null);
    }
  });

  it('excludes an invoice with an unresolved fiscal settlement from suggestions', async () => {
    const invoice = await fixture.invoice('RE-PENDING');
    const transfer = await fixture.transfer('RE-PENDING');
    await prisma.payment.create({
      data: {
        ...fixture.ownership,
        site_id: fixture.site.id,
        invoice_id: invoice.id,
        status: 'PENDING',
        method: 'CARD',
        amount: 120,
        currency: 'EUR',
        idempotency_key: 'pending-fixture',
        request_hash: 'pending-fixture',
      },
    });
    const response = await listSuggestions(transfer.id).expect(200);
    expect(
      response.body.data.map((match: { invoiceId: string }) => match.invoiceId),
    ).not.toContain(invoice.id);
  });

  it('retains the strongest suggestion from a later candidate page', async () => {
    const exact = await fixture.invoice(
      'RE-LATE-PAGE',
      123,
      'f' + randomUUID().slice(1),
    );
    await prisma.invoice.createMany({
      data: Array.from({ length: 200 }, (_, index) => ({
        ...fixture.ownership,
        id: '0' + randomUUID().slice(1),
        site_id: fixture.site.id,
        customer_id: exact.customer_id,
        invoice_number: `RE-PAGE-CANDIDATE-${index}`,
        status: 'ISSUED',
        date: fixture.date,
        due_date: fixture.date,
        total_gross: 123,
        total_net: 100,
        total_tax: 23,
      })),
    });
    const transfer = await fixture.transfer('RE-LATE-PAGE', 123);
    const response = await listSuggestions(transfer.id).expect(200);
    // The named invoice does not count toward the three other suggestions (AUT-2916).
    expect(response.body.data).toHaveLength(4);
    expect(response.body.data[0]).toMatchObject({ invoiceId: exact.id });
  });

  it('suggests every invoice named in the reference beyond the limit of three (AUT-2916)', async () => {
    const named = [];
    for (const number of ['RE-SUM-1', 'RE-SUM-2', 'RE-SUM-3', 'RE-SUM-4'])
      named.push(await fixture.invoice(number));
    const transfer = await fixture.transfer(
      'RE-SUM-1, RE-SUM-2, RE-SUM-3, RE-SUM-4',
      492,
    );
    const response = await listSuggestions(transfer.id).expect(200);
    expect(candidateIds(response.body)).toEqual(
      expect.arrayContaining(named.map(({ id }) => id)),
    );
  });

  it('leaves the invoice untouched when importing a transfer and viewing suggestions', async () => {
    const invoice = await fixture.invoice('RE-IMPORT');
    await prisma.legalEntity.update({
      where: { id: fixture.site.legal_entity_id },
      data: { iban: fixture.receivingIban },
    });
    const xml = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
      <Id>bank-matching</Id><Acct><Id><IBAN>${fixture.receivingIban}</IBAN></Id></Acct>
      <Ntry><Amt Ccy="EUR">120.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts>
      <BookgDt><Dt>${fixture.date.toISOString().slice(0, 10)}</Dt></BookgDt><AcctSvcrRef>IMPORT-MATCH</AcctSvcrRef>
      <NtryDtls><TxDtls><RmtInf><Ustrd>RE-IMPORT</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
      </Stmt></BkToCstmrStmt></Document>`;
    await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', admin)
      .attach('file', Buffer.from(xml), 'fixture.xml')
      .expect(200);
    const transfer = await prisma.bankTransaction.findFirstOrThrow({
      where: { ...fixture.ownership, bank_ref: 'IMPORT-MATCH' },
    });
    await listSuggestions(transfer.id).expect(200);
    expect(
      await prisma.invoice.findFirst({
        where: { ...fixture.ownership, id: invoice.id },
        select: { status: true, payments: { select: { id: true } } },
      }),
    ).toEqual({ status: 'ISSUED', payments: [] });
  });

  it('AUT-2594: refuses to allocate a booking dated in the future and leaves the invoice unpaid', async () => {
    const invoice = await fixture.invoice('RE-FUTURE');
    const transfer = await fixture.transfer('RE-FUTURE');
    await prisma.bankTransaction.update({
      where: { id: transfer.id },
      data: { booking_date: new Date(Date.now() + 3 * 86_400_000) },
    });
    const refused = await confirm(transfer.id, invoice.id).expect(422);
    expect(refused.body.code).toBe('BANK_BOOKING_DATE_IN_FUTURE');
    expect(
      await prisma.payment.count({
        where: { ...fixture.ownership, invoice_id: invoice.id },
      }),
    ).toBe(0);
  });

  it('confirms a full bank payment once without a fiscal receipt', async () => {
    const invoice = await fixture.invoice('RE-FULL');
    const transfer = await fixture.transfer('RE-FULL');
    const result = await confirm(transfer.id, invoice.id).expect(200);
    const retry = await confirm(transfer.id, invoice.id).expect(200);
    expect(retry.body).toEqual(result.body);
    expect(result.body).toMatchObject({
      status: 'MATCHED',
      version: 2,
      unallocatedAmount: '0.00',
    });
    expect(
      await prisma.invoice.findFirst({
        where: { ...fixture.ownership, id: invoice.id },
        select: {
          status: true,
          payments: {
            select: { method: true, status: true, fiscal_receipts: true },
          },
        },
      }),
    ).toEqual({
      status: 'PAID',
      payments: [
        { method: 'BANK_TRANSFER', status: 'SETTLED', fiscal_receipts: [] },
      ],
    });
  });

  it('shows all bank allocations in invoice payment history without fiscal receipts', async () => {
    const invoice = await fixture.invoice('RE-HISTORY');
    const first = await fixture.transfer('RE-HISTORY', 40);
    const second = await fixture.transfer('RE-HISTORY', 80);
    await confirm(first.id, invoice.id).expect(200);
    await confirm(second.id, invoice.id).expect(200);

    const result = await request(app.getHttpServer())
      .get(`/api/invoices/${invoice.id}/settlement`)
      .set('Authorization', admin)
      .expect(200);
    expect(result.body.payment.fiscalReceipts).toEqual([]);
    expect(result.body.bankPayments).toEqual([
      expect.objectContaining({
        amount: '40.00',
        method: 'BANK_TRANSFER',
        status: 'SETTLED',
        bookingDate: first.booking_date.toISOString().slice(0, 10),
        reference: first.bank_ref,
      }),
      expect.objectContaining({
        amount: '80.00',
        method: 'BANK_TRANSFER',
        status: 'SETTLED',
        bookingDate: second.booking_date.toISOString().slice(0, 10),
        reference: second.bank_ref,
      }),
    ]);
  });

  it('never exposes payer name, payment purpose or counter-account in the payment history (AUT-2633)', async () => {
    const invoice = await fixture.invoice('RE-HISTORY-PII');
    // Paid by a third party: payer name differs from the invoice customer and a counter-account is known.
    const transfer = await fixture.transfer(
      'Verwendungszweck RE-HISTORY-PII',
      120,
      {
        name: 'Dritte Zahlerin GmbH',
        // Not hex: random UUIDs in the response can contain any four digits.
        ibanLast4: 'XQ7Z',
        ibanFingerprint: 'fp-third-party-4f8a2c',
      },
    );
    await confirm(transfer.id, invoice.id).expect(200);

    const result = await request(app.getHttpServer())
      .get(`/api/invoices/${invoice.id}/settlement`)
      .set('Authorization', admin)
      .expect(200);
    const [entry] = result.body.bankPayments as Array<Record<string, unknown>>;
    expect(Object.keys(entry).sort()).toEqual(
      [
        'amount',
        'bankTransactionId',
        'bankTransactionStatus',
        'bookingDate',
        'currency',
        'id',
        'manual',
        'method',
        'reference',
        'reversalReason',
        'status',
      ].sort(),
    );
    // AUT-2931: the deep link carries an internal id and the status, no payer data.
    expect(entry).toMatchObject({
      bankTransactionId: transfer.id,
      bankTransactionStatus: 'MATCHED',
    });
    const serialized = JSON.stringify(result.body);
    for (const secret of [
      'Dritte Zahlerin',
      'Verwendungszweck',
      'XQ7Z',
      'fp-third-party-4f8a2c',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(serialized).not.toMatch(/iban/i);
  });

  it('reopens an invoice on undo and retains its reversed payment', async () => {
    const invoice = await fixture.invoice('RE-UNDO');
    const transfer = await fixture.transfer('RE-UNDO');
    await confirm(transfer.id, invoice.id).expect(200);
    const result = await undo(transfer.id).expect(200);
    expect(result.body).toMatchObject({
      status: 'UNMATCHED',
      version: 3,
      unallocatedAmount: '120.00',
    });
    expect(
      await prisma.invoice.findFirst({
        where: { ...fixture.ownership, id: invoice.id },
        select: { status: true, payments: { select: { status: true } } },
      }),
    ).toEqual({ status: 'ISSUED', payments: [{ status: 'REVERSED' }] });
    const settlement = await getSettlement(invoice.id).expect(200);
    expect(settlement.body).toMatchObject({
      invoiceStatus: 'ISSUED',
      payment: null,
      outstanding: '120.00',
    });
    expect(settlement.body.bankPayments).toEqual([
      expect.objectContaining({ amount: '120.00', status: 'REVERSED' }),
    ]);
  });

  it('AUT-2542 settlement shows the valid payment after undoing the second one and keeps the reversal in the history', async () => {
    const invoice = await fixture.invoice('RE-UNDO-TWO', 372.18);
    const first = await fixture.transfer('RE-UNDO-TWO', 60);
    const second = await fixture.transfer('RE-UNDO-TWO', 312.18);
    await confirm(first.id, invoice.id).expect(200);
    await confirm(second.id, invoice.id).expect(200);
    await undo(second.id).expect(200);
    const result = await getSettlement(invoice.id).expect(200);
    expect(result.body.payment).toMatchObject({
      amount: '60.00',
      status: 'SETTLED',
    });
    expect(result.body.outstanding).toBe('312.18');
    expect(result.body.invoiceStatus).toBe('ISSUED');
    expect(result.body.bankPayments).toEqual([
      expect.objectContaining({ amount: '60.00', status: 'SETTLED' }),
      expect.objectContaining({ amount: '312.18', status: 'REVERSED' }),
    ]);
  });

  it('AUT-2542 keeps a reversed cash payment (Storno) in the payment history', async () => {
    const invoice = await fixture.invoice('RE-CASH-STORNO');
    await prisma.payment.create({
      data: {
        ...fixture.ownership,
        site_id: fixture.site.id,
        invoice_id: invoice.id,
        status: 'REVERSED',
        method: 'CASH',
        amount: 120,
        currency: 'EUR',
        idempotency_key: `storno:${invoice.id}`,
        request_hash: 'storno-hash',
      },
    });
    const result = await getSettlement(invoice.id).expect(200);
    expect(result.body.payment).toBeNull();
    expect(result.body.outstanding).toBe('120.00');
    expect(result.body.bankPayments).toEqual([
      expect.objectContaining({
        method: 'CASH',
        amount: '120.00',
        status: 'REVERSED',
      }),
    ]);
  });

  it('rejects undo atomically when the invoice was edited after confirm', async () => {
    const invoice = await fixture.invoice('RE-CONFLICT');
    const transfer = await fixture.transfer('RE-CONFLICT');
    await confirm(transfer.id, invoice.id).expect(200);
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        internal_notes: 'Edited',
        updatedAt: new Date(fixture.date.getTime() + 86400000),
      },
    });
    const conflict = await undo(transfer.id).expect(409);
    expect(conflict.body.code).toBe('BANK_UNDO_INVOICE_CHANGED');
    expect(
      await prisma.invoice.findFirst({
        where: { ...fixture.ownership, id: invoice.id },
        select: { status: true, payments: { select: { status: true } } },
      }),
    ).toEqual({ status: 'PAID', payments: [{ status: 'SETTLED' }] });
    expect(
      await prisma.bankTransaction.findFirst({
        where: { ...fixture.ownership, id: transfer.id },
        select: { status: true, version: true },
      }),
    ).toEqual({ status: 'MATCHED', version: 2 });
  });

  describe('undo after a finalized credit note (AUT-2659)', () => {
    const finalizeCredit = (invoiceId: string, total: number) =>
      prisma.creditNote.create({
        data: {
          ...fixture.ownership,
          original_invoice_id: invoiceId,
          site_id: fixture.site.id,
          date: fixture.date,
          reason: 'Synthetic credit',
          status: 'FINALIZED',
          total_gross: total,
          finalized_at: new Date(),
        },
      });
    const creditState = (id: string) =>
      prisma.creditNote.findFirstOrThrow({
        where: { ...fixture.ownership, id },
        select: { status: true, total_gross: true, finalized_at: true },
      });
    const twoPayments = async (label: string) => {
      const invoice = await fixture.invoice(label, 288);
      const older = await fixture.transfer(label, 100);
      const latest = await fixture.transfer(label, 188);
      const olderResult = await confirm(older.id, invoice.id).expect(200);
      const latestResult = await confirm(latest.id, invoice.id).expect(200);
      return { invoice, older, latest, olderResult, latestResult };
    };

    it('undoes the latest and then the older allocation after a partial credit, leaving the credit untouched', async () => {
      const { invoice, older, latest } = await twoPayments('RE-CN-UNDO');
      const credit = await finalizeCredit(invoice.id, 120);
      const before = await creditState(credit.id);
      const first = await undo(latest.id).expect(200);
      expect(first.body).toMatchObject({ status: 'UNMATCHED' });
      expect((await invoiceState(invoice.id))?.status).toBe('ISSUED');
      expect(
        (await getSettlement(invoice.id).expect(200)).body.outstanding,
      ).toBe('68.00');
      await undo(older.id).expect(200);
      expect(
        (await getSettlement(invoice.id).expect(200)).body.outstanding,
      ).toBe('168.00');
      expect(await invoiceState(invoice.id)).toMatchObject({
        status: 'ISSUED',
        payments: [{ status: 'REVERSED' }, { status: 'REVERSED' }],
      });
      expect(await creditState(credit.id)).toEqual(before);
      const audits = await prisma.auditLog.count({
        where: {
          tenant_id: fixture.ownership.tenant_id,
          entity_type: 'BankTransaction',
          entity_id: { in: [older.id, latest.id] },
          after: { path: ['event'], equals: 'bank_reconciliation.undo' },
        },
      });
      expect(audits).toBe(2);
    });

    it('undoes an allocation made before the credit without a migration (revision without v2)', async () => {
      const invoice = await fixture.invoice('RE-CN-LEGACY', 120);
      const transfer = await fixture.transfer('RE-CN-LEGACY', 120);
      await confirm(transfer.id, invoice.id).expect(200);
      const stored = await prisma.invoice.findFirstOrThrow({
        where: { ...fixture.ownership, id: invoice.id },
        select: { updatedAt: true, status: true, total_gross: true },
      });
      const legacy = createHash('sha256')
        .update(
          JSON.stringify({
            updatedAt: stored.updatedAt,
            status: stored.status,
            gross: stored.total_gross,
            credits: [],
            payments: [],
          }),
        )
        .digest('hex');
      await prisma.payment.updateMany({
        where: { ...fixture.ownership, invoice_id: invoice.id },
        data: { bank_invoice_revision: legacy },
      });
      await finalizeCredit(invoice.id, 20);
      await undo(transfer.id).expect(200);
      expect((await invoiceState(invoice.id))?.status).toBe('ISSUED');
    });

    it('still undoes when the credit was finalized before the allocation', async () => {
      const invoice = await fixture.invoice('RE-CN-BEFORE', 120);
      const credit = await finalizeCredit(invoice.id, 20);
      const transfer = await fixture.transfer('RE-CN-BEFORE', 100);
      await confirm(transfer.id, invoice.id).expect(200);
      await undo(transfer.id).expect(200);
      expect((await creditState(credit.id)).status).toBe('FINALIZED');
    });

    it('rejects undoing an older allocation first with BANK_UNDO_NOT_LATEST', async () => {
      const { older, olderResult } = await twoPayments('RE-CN-ORDER');
      const result = await undo(
        older.id,
        2,
        olderResult.body.allocations[0].id,
      ).expect(409);
      expect(result.body.code).toBe('BANK_UNDO_NOT_LATEST');
    });

    it('refuses undoing the first of three allocations after the third was undone', async () => {
      const invoice = await fixture.invoice('RE-CN-THREE', 300);
      const transfers = [
        await fixture.transfer('RE-CN-THREE', 100),
        await fixture.transfer('RE-CN-THREE', 100),
        await fixture.transfer('RE-CN-THREE', 100),
      ];
      for (const transfer of transfers)
        await confirm(transfer.id, invoice.id).expect(200);
      await undo(transfers[2].id).expect(200);
      const result = await undo(transfers[0].id).expect(409);
      expect(result.body.code).toBe('BANK_UNDO_NOT_LATEST');
      await undo(transfers[1].id).expect(200);
      await undo(transfers[0].id).expect(200);
    });

    it.each([
      ['a site the user does not belong to', 'site'],
      ['another legal entity of the same tenant', 'entity'],
    ] as const)(
      'refuses undo of an allocation in %s and changes nothing',
      async (_label, kind) => {
        const { tenant_id } = fixture.ownership;
        const invoice = await fixture.invoice(`RE-CN-SCOPE-${kind}`, 120);
        const credit = await finalizeCredit(invoice.id, 20);
        const transfer = await fixture.transfer(`RE-CN-SCOPE-${kind}`, 100);
        await confirm(transfer.id, invoice.id).expect(200);
        const entity =
          kind === 'entity'
            ? await prisma.legalEntity.create({
                data: { tenant_id, name: 'Undo Entity', country_iso: 'AT' },
              })
            : null;
        const site = await prisma.site.create({
          data: {
            tenant_id,
            legal_entity_id: entity?.id ?? fixture.ownership.legal_entity_id,
            name: `Undo ${kind}`,
            code: `UNDO-${kind.toUpperCase()}`,
          },
        });
        if (entity) {
          const member = await prisma.tenantMember.findFirstOrThrow({
            where: { tenant_id, role: 'ADMIN', is_active: true },
          });
          await prisma.siteMembership.create({
            data: { tenant_id, user_id: member.user_id, site_id: site.id },
          });
        }
        await prisma.invoice.update({
          where: { id: invoice.id },
          data: { site_id: site.id, legal_entity_id: site.legal_entity_id },
        });
        if (kind === 'site')
          await prisma.payment.updateMany({
            where: { invoice_id: invoice.id },
            data: { site_id: site.id },
          });
        const before = await creditState(credit.id);
        await undo(transfer.id).expect(404);
        // The invoice moved out of the fixture's legal entity, so look it up by tenant only.
        expect(
          await prisma.invoice.findFirst({
            where: { tenant_id, id: invoice.id },
            select: { status: true, payments: { select: { status: true } } },
          }),
        ).toEqual({ status: 'PAID', payments: [{ status: 'SETTLED' }] });
        expect(await creditState(credit.id)).toEqual(before);
      },
    );

    it('keeps the credit note and refuses undo from another tenant', async () => {
      const invoice = await fixture.invoice('RE-CN-FOREIGN', 120);
      const credit = await finalizeCredit(invoice.id, 20);
      const transfer = await fixture.transfer('RE-CN-FOREIGN', 100);
      await confirm(transfer.id, invoice.id).expect(200);
      const other = await createTestTenant(base, 'bank-undo-foreign');
      const foreign = `Bearer ${createTestAuthToken(app.get(AuthService), other)}`;
      await undo(transfer.id).set('Authorization', foreign).expect(404);
      expect(await invoiceState(invoice.id)).toMatchObject({ status: 'PAID' });
      expect((await creditState(credit.id)).status).toBe('FINALIZED');
    });
  });

  it('hides all routes when disabled and preserves the admin grant when enabled', async () => {
    const invoice = await fixture.invoice('RE-GRANT');
    const transfer = await fixture.transfer('RE-GRANT');
    const ignore = (header: string, expectedVersion = 1) =>
      request(app.getHttpServer())
        .post(`${path(transfer.id)}/ignore`)
        .set('Authorization', header)
        .send({ expectedVersion, reason: 'Unrelated transfer' });
    await fixture.enable(false);
    try {
      await listSuggestions(transfer.id).expect(404);
      await listSuggestions(transfer.id, sales).expect(404);
      await confirm(transfer.id, invoice.id).expect(404);
      await undo(transfer.id, 1).expect(404);
      await ignore(admin).expect(404);
    } finally {
      await fixture.enable(true);
    }
    await listSuggestions(transfer.id, sales).expect(403);
    await confirm(transfer.id, invoice.id)
      .set('Authorization', sales)
      .expect(403);
    await undo(transfer.id, 1).set('Authorization', sales).expect(403);
    await ignore(sales).expect(403);
    await listSuggestions(transfer.id).expect(200);
    const ignored = await ignore(admin).expect(200);
    expect(ignored.body).toMatchObject({
      status: 'IGNORED',
      version: 2,
      allocations: [],
    });
    await ignore(admin).expect(409);
    const restored = await undo(transfer.id).expect(200);
    expect(restored.body).toMatchObject({
      status: 'UNMATCHED',
      version: 3,
      allocations: [],
    });
  });

  it('lists ignored credits with reason, actor and time, apart from skipped debits', async () => {
    const credit = await fixture.transfer('RE-IGNORED-LIST');
    const debit = await prisma.bankTransaction.create({
      data: {
        ...fixture.ownership,
        import_id: credit.import_id,
        receiving_iban: fixture.receivingIban,
        booking_date: fixture.date,
        amount: 55,
        currency: 'EUR',
        is_credit: false,
        bank_ref: randomUUID(),
        status: 'IGNORED',
      },
    });
    await request(app.getHttpServer())
      .post(`${path(credit.id)}/ignore`)
      .set('Authorization', admin)
      .send({ expectedVersion: 1, reason: 'Private Einzahlung' })
      .expect(200);
    const list = (direction: string, header = admin) =>
      request(app.getHttpServer())
        .get(
          `/api/bank-reconciliation/transactions?status=IGNORED&direction=${direction}&limit=100`,
        )
        .set('Authorization', header);
    const credits = await list('CREDIT').expect(200);
    const ids = credits.body.data.map((row: { id: string }) => row.id);
    expect(ids).toContain(credit.id);
    expect(ids).not.toContain(debit.id);
    const row = credits.body.data.find(
      (item: { id: string }) => item.id === credit.id,
    );
    expect(row).toMatchObject({
      ignored_reason: 'Private Einzahlung',
      ignored_by: expect.any(String),
    });
    // Test users have no first/last name: the actor is shown by e-mail.
    expect(row.ignored_by).toContain('@');
    expect(new Date(row.ignored_at).getTime()).not.toBeNaN();
    const debits = await list('DEBIT').expect(200);
    const debitRow = debits.body.data.find(
      (item: { id: string }) => item.id === debit.id,
    );
    expect(debitRow).toMatchObject({
      ignored_reason: null,
      ignored_by: null,
      ignored_at: null,
    });
    expect(debits.body.data.map((r: { id: string }) => r.id)).not.toContain(
      credit.id,
    );
    await list('SIDEWAYS').expect(400);
    await list('CREDIT', sales).expect(403);
  });

  it('never lists ignored rows or ignore details of another tenant', async () => {
    const own = await fixture.transfer('RE-IGN-OWN');
    await request(app.getHttpServer())
      .post(`${path(own.id)}/ignore`)
      .set('Authorization', admin)
      .send({ expectedVersion: 1, reason: 'Own reason' })
      .expect(200);

    const otherTenant = await createTestTenant(base, 'bank-ignored-other');
    const otherPrisma = createTenantAwarePrisma(base, otherTenant.tenantId);
    const otherFixture = await bankFixture(otherPrisma, otherTenant.tenantId);
    const foreignCredit = await otherFixture.transfer('RE-IGN-FOREIGN');
    await otherPrisma.bankTransaction.update({
      where: { id: foreignCredit.id },
      data: { status: 'IGNORED', version: 2 },
    });
    const foreignDebit = await otherPrisma.bankTransaction.create({
      data: {
        ...otherFixture.ownership,
        import_id: foreignCredit.import_id,
        receiving_iban: otherFixture.receivingIban,
        booking_date: otherFixture.date,
        amount: 77,
        currency: 'EUR',
        is_credit: false,
        bank_ref: randomUUID(),
        status: 'IGNORED',
      },
    });
    await otherPrisma.auditLog.create({
      data: {
        tenant_id: otherTenant.tenantId,
        entity_type: 'BankTransaction',
        entity_id: foreignCredit.id,
        action: 'UPDATE',
        actor_type: 'USER',
        actor_email: 'foreign@example.com',
        after: {
          event: 'bank_reconciliation.ignore',
          reason: 'Foreign reason',
        },
      },
    });

    for (const direction of ['CREDIT', 'DEBIT']) {
      const response = await request(app.getHttpServer())
        .get(
          `/api/bank-reconciliation/transactions?status=IGNORED&direction=${direction}&limit=100`,
        )
        .set('Authorization', admin)
        .expect(200);
      const ids = response.body.data.map((row: { id: string }) => row.id);
      expect(ids).not.toContain(foreignCredit.id);
      expect(ids).not.toContain(foreignDebit.id);
      expect(JSON.stringify(response.body)).not.toContain('Foreign reason');
      expect(JSON.stringify(response.body)).not.toContain(
        'foreign@example.com',
      );
    }
    const credits = await request(app.getHttpServer())
      .get(
        '/api/bank-reconciliation/transactions?status=IGNORED&direction=CREDIT&limit=100',
      )
      .set('Authorization', admin)
      .expect(200);
    expect(
      credits.body.data.find((row: { id: string }) => row.id === own.id),
    ).toMatchObject({ ignored_reason: 'Own reason' });
  });

  it('splits one transfer against net outstanding and leaves the partial invoice issued', async () => {
    const first = await fixture.invoice('RE-SPLIT-A');
    const second = await fixture.invoice('RE-SPLIT-B');
    await prisma.creditNote.create({
      data: {
        ...fixture.ownership,
        original_invoice_id: first.id,
        site_id: fixture.site.id,
        date: fixture.date,
        reason: 'Synthetic credit',
        status: 'FINALIZED',
        total_gross: 20,
      },
    });
    const transfer = await fixture.transfer('RE-SPLIT-A RE-SPLIT-B', 150);
    const result = await request(app.getHttpServer())
      .post(`${path(transfer.id)}/confirm`)
      .set('Authorization', admin)
      .send({
        transactionVersion: 1,
        allocations: [
          { invoiceId: first.id, amount: '100.00' },
          { invoiceId: second.id, amount: '50.00' },
        ],
      })
      .expect(200);
    expect(result.body.allocations).toHaveLength(2);
    const rows = await prisma.invoice.findMany({
      where: { id: { in: [first.id, second.id] } },
      orderBy: { invoice_number: 'asc' },
      select: { status: true },
    });
    expect(rows.map(({ status }) => status)).toEqual(['PAID', 'ISSUED']);
    const selected = result.body.allocations.find(
      (allocation: { invoiceId: string }) => allocation.invoiceId === first.id,
    );
    const undone = await undo(transfer.id, 2, selected.id).expect(200);
    expect(undone.body).toMatchObject({
      status: 'MATCHED',
      unallocatedAmount: '100.00',
      allocations: [{ invoiceId: second.id, amount: '50.00' }],
    });
  });

  describe('partially allocated credits (AUT-1313)', () => {
    const listOpen = () =>
      request(app.getHttpServer())
        .get(
          `/api/bank-reconciliation/transactions?status=UNMATCHED&includePartial=true&limit=100&legal_entity_id=${fixture.ownership.legal_entity_id}`,
        )
        .set('Authorization', admin);
    const find = (body: { data: { id: string }[] }, id: string) =>
      body.data.find((row) => row.id === id);

    it('keeps a partially allocated credit in the open list with allocated and remaining amount', async () => {
      const first = await fixture.invoice('RE-PART-A', 80);
      const second = await fixture.invoice('RE-PART-B', 40);
      const transfer = await fixture.transfer('RE-PART-A und RE-PART-B', 120);
      await confirm(transfer.id, first.id).expect(200);
      const open = await listOpen().expect(200);
      expect(find(open.body, transfer.id)).toMatchObject({
        status: 'MATCHED',
        allocated_amount: '80.00',
        unallocated_amount: '40.00',
      });
      await confirm(transfer.id, second.id, 2).expect(200);
      const after = await listOpen().expect(200);
      expect(find(after.body, transfer.id)).toBeUndefined();
    });

    it('returns only the partial credit when many credits are fully allocated', async () => {
      const full = [] as { id: string }[];
      for (const n of ['A', 'B', 'C']) {
        const invoice = await fixture.invoice(`RE-FULL-${n}`, 50);
        const transfer = await fixture.transfer(`RE-FULL-${n}`, 50);
        await confirm(transfer.id, invoice.id).expect(200);
        full.push(transfer);
      }
      const invoice = await fixture.invoice('RE-ONLYPART', 30);
      const partial = await fixture.transfer('RE-ONLYPART', 70);
      await confirm(partial.id, invoice.id).expect(200);
      const open = await listOpen().expect(200);
      expect(find(open.body, partial.id)).toBeDefined();
      for (const row of full) expect(find(open.body, row.id)).toBeUndefined();
      for (const row of open.body.data as {
        status: string;
        unallocated_amount: string;
      }[]) {
        expect(
          row.status === 'UNMATCHED' || Number(row.unallocated_amount) > 0,
        ).toBe(true);
      }
    });

    it('leaves out partial credits of another legal entity and another tenant', async () => {
      const entity = await prisma.legalEntity.create({
        data: {
          tenant_id: fixture.ownership.tenant_id,
          name: 'Other Entity GmbH',
          country_iso: 'AT',
          is_active: true,
          address_street: 'Hauptstraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          vat_id: 'ATU99999999',
          payment_terms_days: 14,
          payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
        },
      });
      const ownTransfer = await fixture.transfer('RE-SCOPE-OWN', 100);
      const statement = await prisma.bankStatementImport.create({
        data: {
          tenant_id: fixture.ownership.tenant_id,
          legal_entity_id: entity.id,
          receiving_iban: fixture.receivingIban,
          file_name: 'other-entity.xml',
          file_sha256: randomUUID(),
        },
      });
      const otherEntityTx = await prisma.bankTransaction.create({
        data: {
          tenant_id: fixture.ownership.tenant_id,
          legal_entity_id: entity.id,
          import_id: statement.id,
          receiving_iban: fixture.receivingIban,
          booking_date: fixture.date,
          amount: 100,
          currency: 'EUR',
          is_credit: true,
          bank_ref: randomUUID(),
          status: 'MATCHED',
          has_open_remainder: true,
        },
      });
      const otherTenant = await createTestTenant(base, 'bank-scope-other');
      const otherPrisma = createTenantAwarePrisma(base, otherTenant.tenantId);
      const otherFixture = await bankFixture(otherPrisma, otherTenant.tenantId);
      const foreign = await otherFixture.transfer('RE-SCOPE-FOREIGN', 100);
      await otherPrisma.bankTransaction.update({
        where: { id: foreign.id },
        data: { status: 'MATCHED', has_open_remainder: true },
      });
      await prisma.bankTransaction.update({
        where: { id: ownTransfer.id },
        data: { status: 'MATCHED', has_open_remainder: true },
      });

      const scoped = await listOpen().expect(200);
      expect(find(scoped.body, ownTransfer.id)).toBeDefined();
      expect(find(scoped.body, otherEntityTx.id)).toBeUndefined();
      expect(find(scoped.body, foreign.id)).toBeUndefined();

      const listAll = () =>
        request(app.getHttpServer())
          .get(
            '/api/bank-reconciliation/transactions?status=UNMATCHED&includePartial=true&limit=100',
          )
          .set('Authorization', admin)
          .expect(200);
      // Without a site of the other company its payments stay hidden; with one they are listed.
      const beforeJoin = await listAll();
      expect(find(beforeJoin.body, ownTransfer.id)).toBeDefined();
      expect(find(beforeJoin.body, otherEntityTx.id)).toBeUndefined();
      const { tenant_id } = fixture.ownership;
      const otherSite = await prisma.site.create({
        data: {
          tenant_id,
          legal_entity_id: entity.id,
          name: 'Other entity site',
          code: 'OTHER-ENTITY',
        },
      });
      const member = await prisma.tenantMember.findFirstOrThrow({
        where: { tenant_id, role: 'ADMIN', is_active: true },
      });
      await prisma.siteMembership.create({
        data: { tenant_id, user_id: member.user_id, site_id: otherSite.id },
      });

      const unscoped = await listAll();
      expect(find(unscoped.body, otherEntityTx.id)).toBeDefined();
      expect(find(unscoped.body, foreign.id)).toBeUndefined();
    });

    it('lists allocations with invoice number and amount in the MATCHED list (AUT-1319)', async () => {
      const first = await fixture.invoice('RE-ALLOC-A', 80);
      const second = await fixture.invoice('RE-ALLOC-B', 40);
      const transfer = await fixture.transfer('RE-ALLOC-A RE-ALLOC-B', 120);
      await confirm(transfer.id, first.id).expect(200);
      await confirm(transfer.id, second.id, 2).expect(200);
      const matched = await request(app.getHttpServer())
        .get(
          `/api/bank-reconciliation/transactions?status=MATCHED&limit=100&legal_entity_id=${fixture.ownership.legal_entity_id}`,
        )
        .set('Authorization', admin)
        .expect(200);
      const row = (matched.body as { data: { id: string }[] }).data.find(
        ({ id }) => id === transfer.id,
      ) as unknown as {
        allocations: {
          id: string;
          invoice_id: string;
          invoice_number: string;
          amount: string;
          confirmed_at: string;
        }[];
      };
      expect(row.allocations).toMatchObject([
        { invoice_id: first.id, invoice_number: 'RE-ALLOC-A', amount: '80.00' },
        {
          invoice_id: second.id,
          invoice_number: 'RE-ALLOC-B',
          amount: '40.00',
        },
      ]);
      expect(row.allocations[0].confirmed_at).toEqual(expect.any(String));
    });

    it('undoes only the latest allocation of a partially allocated credit', async () => {
      const first = await fixture.invoice('RE-PUNDO-A', 80);
      const second = await fixture.invoice('RE-PUNDO-B', 40);
      const transfer = await fixture.transfer('RE-PUNDO-A RE-PUNDO-B', 120);
      await confirm(transfer.id, first.id).expect(200);
      await confirm(transfer.id, second.id, 2).expect(200);
      const undone = await undo(transfer.id, 3).expect(200);
      expect(undone.body).toMatchObject({
        status: 'MATCHED',
        unallocatedAmount: '40.00',
        allocations: [{ invoiceId: first.id, amount: '80.00' }],
      });
      const open = await listOpen().expect(200);
      expect(find(open.body, transfer.id)).toMatchObject({
        allocated_amount: '80.00',
        unallocated_amount: '40.00',
      });
    });
  });

  describe('FINALIZED invoices (AUT-1078, ADR-0040 amendment)', () => {
    const finalized = (number: string) =>
      fixture.invoice(number, 120, undefined, 'FINALIZED');
    const invoiceStatus = async (id: string) =>
      (
        await prisma.invoice.findFirstOrThrow({
          where: { ...fixture.ownership, id },
          select: { status: true },
        })
      ).status;
    const partiallyPaid = async (number: string) => {
      const invoice = await finalized(number);
      await confirm((await fixture.transfer(number, 40)).id, invoice.id).expect(
        200,
      );
      return invoice;
    };

    // Regression: candidates were ISSUED-only, so FINALIZED sales and vehicle invoices never showed up.
    it('lists a FINALIZED invoice with outstanding balance as a candidate', async () => {
      const invoice = await finalized('RE-FIN-CANDIDATE');
      const transfer = await fixture.transfer('RE-FIN-CANDIDATE');
      const response = await listSuggestions(transfer.id).expect(200);
      expect(response.body.data[0]).toMatchObject({
        invoiceId: invoice.id,
        outstandingAmount: '120.00',
      });
    });

    // Regression: a partial bank payment lifted a FINALIZED invoice to ISSUED.
    it('keeps a partially paid FINALIZED invoice FINALIZED and lowers its outstanding', async () => {
      const invoice = await partiallyPaid('RE-FIN-PARTIAL');
      expect(await invoiceStatus(invoice.id)).toBe('FINALIZED');
      const next = await fixture.transfer('RE-FIN-PARTIAL', 80);
      const response = await listSuggestions(next.id).expect(200);
      expect(response.body.data[0]).toMatchObject({
        invoiceId: invoice.id,
        outstandingAmount: '80.00',
      });
    });

    it('marks a FINALIZED invoice PAID when the remaining amount is allocated', async () => {
      const invoice = await partiallyPaid('RE-FIN-REMAINDER');
      const rest = await fixture.transfer('RE-FIN-REMAINDER', 80);
      await confirm(rest.id, invoice.id).expect(200);
      expect(await invoiceStatus(invoice.id)).toBe('PAID');
    });

    // Regression: undo reopened every paid invoice as ISSUED, regardless of its status before the payment.
    it('returns a paid FINALIZED invoice to FINALIZED when its allocation is undone', async () => {
      const invoice = await partiallyPaid('RE-FIN-UNDO');
      const rest = await fixture.transfer('RE-FIN-UNDO', 80);
      await confirm(rest.id, invoice.id).expect(200);
      await undo(rest.id).expect(200);
      expect(await invoiceStatus(invoice.id)).toBe('FINALIZED');
    });
  });

  it('rejects competing confirmations that would collectively overpay an invoice', async () => {
    const invoice = await fixture.invoice('RE-COMPETING');
    const transfers = await Promise.all([
      fixture.transfer('RE-COMPETING', 80),
      fixture.transfer('RE-COMPETING', 80),
    ]);
    const responses = await Promise.all(
      transfers.map((transfer) =>
        request(app.getHttpServer())
          .post(`${path(transfer.id)}/confirm`)
          .set('Authorization', admin)
          .send({
            transactionVersion: 1,
            allocations: [{ invoiceId: invoice.id, amount: '80.00' }],
          }),
      ),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
    expect(
      await prisma.payment.count({
        where: {
          ...fixture.ownership,
          site_id: fixture.site.id,
          invoice_id: invoice.id,
        },
      }),
    ).toBe(1);
  });

  it('excludes another legal entity even when the admin belongs to both sites', async () => {
    const foreign = await fixture.invoice('RE-FOREIGN-ENTITY');
    const { tenant_id } = fixture.ownership;
    const entity = await prisma.legalEntity.create({
      data: { tenant_id, name: 'Synthetic Legal Entity', country_iso: 'AT' },
    });
    const site = await prisma.site.create({
      data: {
        tenant_id,
        legal_entity_id: entity.id,
        name: 'Secondary',
        code: 'SECOND',
      },
    });
    const member = await prisma.tenantMember.findFirstOrThrow({
      where: { tenant_id, role: 'ADMIN', is_active: true },
    });
    await prisma.siteMembership.create({
      data: { tenant_id, user_id: member.user_id, site_id: site.id },
    });
    await prisma.invoice.update({
      where: { id: foreign.id },
      data: { legal_entity_id: entity.id, site_id: site.id },
    });
    const transfer = await fixture.transfer('RE-FOREIGN-ENTITY');
    const suggestions = await listSuggestions(transfer.id).expect(200);
    expect(candidateIds(suggestions.body)).not.toContain(foreign.id);
    await confirm(transfer.id, foreign.id).expect(404);
  });

  describe('one code per refusal ground (AUT-2546)', () => {
    const allocate = (id: string, allocations: unknown) =>
      request(app.getHttpServer())
        .post(`${path(id)}/confirm`)
        .set('Authorization', admin)
        .send({ transactionVersion: 1, allocations });

    it('answers 400 BANK_ALLOCATION_INVALID_AMOUNT for amount 0', async () => {
      const invoice = await fixture.invoice('RE-2546-ZERO');
      const transfer = await fixture.transfer('RE-2546-ZERO');
      const res = await allocate(transfer.id, [
        { invoiceId: invoice.id, amount: '0' },
      ]).expect(400);
      expect(res.body.code).toBe('BANK_ALLOCATION_INVALID_AMOUNT');
    });

    it('answers 409 BANK_FOREIGN_CURRENCY for a CHF booking', async () => {
      const invoice = await fixture.invoice('RE-2546-CHF');
      const transfer = await fixture.transfer('RE-2546-CHF');
      await prisma.bankTransaction.update({
        where: { id: transfer.id },
        data: { currency: 'CHF' },
      });
      const res = await confirm(transfer.id, invoice.id).expect(409);
      expect(res.body.code).toBe('BANK_FOREIGN_CURRENCY');
    });

    it('answers 409 BANK_INVOICE_NOT_OPEN with the status for a draft', async () => {
      const invoice = await fixture.invoice('RE-2546-DRAFT');
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: { status: 'DRAFT' },
      });
      const transfer = await fixture.transfer('RE-2546-DRAFT');
      const res = await confirm(transfer.id, invoice.id).expect(409);
      expect(res.body.code).toBe('BANK_INVOICE_NOT_OPEN');
      expect(res.body.invoiceStatus).toBe('DRAFT');
    });

    it('answers 409 BANK_ALLOCATION_EXCEEDS_BALANCE above the invoice balance', async () => {
      const invoice = await fixture.invoice('RE-2546-BAL', 50);
      const transfer = await fixture.transfer('RE-2546-BAL', 120);
      const res = await allocate(transfer.id, [
        { invoiceId: invoice.id, amount: '80.00' },
      ]).expect(409);
      expect(res.body.code).toBe('BANK_ALLOCATION_EXCEEDS_BALANCE');
    });

    it('answers 409 BANK_ALLOCATION_EXCEEDS_TRANSFER above the transfer', async () => {
      const invoice = await fixture.invoice('RE-2546-TRF', 300);
      const transfer = await fixture.transfer('RE-2546-TRF', 120);
      const res = await allocate(transfer.id, [
        { invoiceId: invoice.id, amount: '200.00' },
      ]).expect(409);
      expect(res.body.code).toBe('BANK_ALLOCATION_EXCEEDS_TRANSFER');
    });

    it('answers 404 BANK_INVOICE_NOT_FOUND for an unknown invoice', async () => {
      const transfer = await fixture.transfer('RE-2546-404');
      const res = await confirm(
        transfer.id,
        '00000000-0000-4000-8000-000000002546',
      ).expect(404);
      expect(res.body.code).toBe('BANK_INVOICE_NOT_FOUND');
    });
  });

  describe('referenced invoices that cannot be allocated (AUT-1317)', () => {
    it('names a credited invoice with its credit note', async () => {
      const credited = await fixture.invoice('RE-2026-7001', 100);
      await prisma.creditNote.create({
        data: {
          ...fixture.ownership,
          site_id: fixture.site.id,
          original_invoice_id: credited.id,
          status: 'FINALIZED',
          credit_number: 'CN-2026-7001',
          date: fixture.date,
          reason: 'Fixture',
          total_net: 100,
          total_tax: '0.00',
          total_gross: 100,
        },
      });
      const open = await fixture.invoice('RE-2026-7002', 50);
      const transfer = await fixture.transfer(
        'RE-2026-7001 RE-2026-7002 RE-2026-7003',
        400,
      );
      const { body } = await listSuggestions(transfer.id).expect(200);
      expect(body.referencedInvoices).toEqual([
        {
          invoiceId: credited.id,
          invoiceNumber: 'RE-2026-7001',
          reason: 'CREDITED',
          creditNoteNumbers: ['CN-2026-7001'],
        },
      ]);
      expect(candidateIds(body)).toContain(open.id);
    });

    it('names a cancelled invoice and a paid invoice', async () => {
      const cancelled = await fixture.invoice('RE-2026-7011', 80);
      await prisma.invoice.update({
        where: { id: cancelled.id },
        data: { status: 'CANCELLED' },
      });
      const paid = await fixture.invoice('RE-2026-7012', 80);
      await prisma.invoice.update({
        where: { id: paid.id },
        data: { status: 'PAID' },
      });
      const transfer = await fixture.transfer('RE-2026-7011 / RE-2026-7012');
      const { body } = await listSuggestions(transfer.id).expect(200);
      expect(
        body.referencedInvoices.map(
          (row: { invoiceNumber: string; reason: string }) =>
            `${row.invoiceNumber}:${row.reason}`,
        ),
      ).toEqual(['RE-2026-7011:CANCELLED', 'RE-2026-7012:PAID']);
    });

    it('names an invoice of an inaccessible site by number only (AUT-2923)', async () => {
      const hidden = await fixture.invoice('RE-2026-7021', 80);
      const { tenant_id } = fixture.ownership;
      const site = await prisma.site.create({
        data: {
          tenant_id,
          legal_entity_id: fixture.ownership.legal_entity_id,
          name: 'No access',
          code: 'NOACC',
        },
      });
      await prisma.invoice.update({
        where: { id: hidden.id },
        data: { site_id: site.id, status: 'PAID' },
      });
      // RE-2026-7029 does not exist: it stays silent, unlike the inaccessible one.
      const transfer = await fixture.transfer('RE-2026-7021 RE-2026-7029');
      const { body } = await listSuggestions(transfer.id).expect(200);
      expect(body.referencedInvoices).toEqual([
        {
          invoiceId: null,
          invoiceNumber: 'RE-2026-7021',
          reason: 'NO_SITE_ACCESS',
          creditNoteNumbers: [],
        },
      ]);
      expect(JSON.stringify(body)).not.toContain(hidden.id);
    });

    it('finds a custom number format and ignores the same number in another tenant', async () => {
      const own = await fixture.invoice('AT-2026/7031', 80);
      await prisma.invoice.update({
        where: { id: own.id },
        data: { status: 'PAID' },
      });
      const other = await createTestTenant(base, 'bank-referenced-other');
      const otherFixture = await bankFixture(
        createTenantAwarePrisma(base, other.tenantId),
        other.tenantId,
      );
      const foreign = await otherFixture.invoice('AT-2026/7032', 80);
      const transfer = await fixture.transfer(
        'Zahlung AT-2026/7031 AT-2026/7032',
      );
      const { body } = await listSuggestions(transfer.id).expect(200);
      expect(body.referencedInvoices).toEqual([
        {
          invoiceId: own.id,
          invoiceNumber: 'AT-2026/7031',
          reason: 'PAID',
          creditNoteNumbers: [],
        },
      ]);
      expect(JSON.stringify(body)).not.toContain(foreign.id);
    });

    it('does not flag the invoice a partial allocation just paid; the other one stays a candidate (AUT-2302)', async () => {
      const paidHere = await fixture.invoice('RE-2026-7041', 60);
      const rest = await fixture.invoice('RE-2026-7042', 40);
      const transfer = await fixture.transfer(
        'RE-2026-7041 und RE-2026-7042',
        100,
      );
      await request(app.getHttpServer())
        .post(`${path(transfer.id)}/confirm`)
        .set('Authorization', admin)
        .send({
          transactionVersion: 1,
          allocations: [{ invoiceId: paidHere.id, amount: '60.00' }],
        })
        .expect(200);
      const { body } = await listSuggestions(transfer.id).expect(200);
      expect(body.referencedInvoices).toEqual([]);
      expect(candidateIds(body)).toContain(rest.id);
    });

    it('does not flag a partly credited invoice settled by this transfer (AUT-2302)', async () => {
      const invoice = await fixture.invoice('RE-2026-7051', 100);
      await prisma.creditNote.create({
        data: {
          ...fixture.ownership,
          site_id: fixture.site.id,
          original_invoice_id: invoice.id,
          status: 'FINALIZED',
          credit_number: 'CN-2026-7051',
          date: fixture.date,
          reason: 'Fixture',
          total_net: 20,
          total_tax: '0.00',
          total_gross: 20,
        },
      });
      const transfer = await fixture.transfer('RE-2026-7051 RE-2026-7052', 80);
      await request(app.getHttpServer())
        .post(`${path(transfer.id)}/confirm`)
        .set('Authorization', admin)
        .send({
          transactionVersion: 1,
          allocations: [{ invoiceId: invoice.id, amount: '80.00' }],
        })
        .expect(200);
      const { body } = await listSuggestions(transfer.id).expect(200);
      expect(body.referencedInvoices).toEqual([]);
    });

    it('rejects a non-admin member', async () => {
      const transfer = await fixture.transfer('RE-2026-7001');
      await listSuggestions(transfer.id, sales).expect(403);
    });
  });

  describe('manual candidate search (AUT-1314)', () => {
    const confirmManual = (id: string, invoiceId: string) =>
      request(app.getHttpServer())
        .post(`${path(id)}/confirm`)
        .set('Authorization', admin)
        .send({
          transactionVersion: 1,
          source: 'MANUAL',
          allocations: [{ invoiceId, amount: '70.00' }],
        })
        .expect(200);

    const search = (id: string, q: string, header = admin) =>
      request(app.getHttpServer())
        .get(`${path(id)}/candidates`)
        .query({ q })
        .set('Authorization', header);

    it('finds an open invoice by number even when the transfer has no matching reference', async () => {
      const invoice = await fixture.invoice('RE-CAND-FIND');
      const transfer = await fixture.transfer('Anzahlung Winterreifen', 50);
      const response = await search(transfer.id, 'cand-find').expect(200);
      expect(response.body.data).toEqual([
        expect.objectContaining({
          invoiceId: invoice.id,
          invoiceNumber: 'RE-CAND-FIND',
          outstandingAmount: '120.00',
          suggestedAmount: '50.00',
        }),
      ]);
    });

    it('finds an open invoice by amount and confirms it manually with an edited amount', async () => {
      // A distinctive amount: many invoices of this file share 120,00 and the search returns at most 20 hits.
      const invoice = await fixture.invoice('RE-CAND-AMOUNT', 123.45);
      const transfer = await fixture.transfer('Sonstiges', 200);
      const response = await search(transfer.id, '123,45').expect(200);
      expect(candidateIds(response.body)).toContain(invoice.id);
      await confirmManual(transfer.id, invoice.id);
    });

    it('finds an invoice by first and last name and by name plus number', async () => {
      const customer = await prisma.customer.create({
        data: {
          tenant_id: fixture.ownership.tenant_id,
          first_name: 'Zora',
          last_name: 'Quellmalz',
        },
      });
      const invoice = await fixture.invoice('RE-CAND-NAME');
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: { customer_id: customer.id },
      });
      const transfer = await fixture.transfer('Sonstiges', 20);
      for (const q of ['Zora Quellmalz', 'quellmalz zora', 'Zora CAND-NAME']) {
        const response = await search(transfer.id, q).expect(200);
        expect(candidateIds(response.body)).toEqual([invoice.id]);
      }
      const miss = await search(transfer.id, 'Zora Nobody').expect(200);
      expect(miss.body.data).toEqual([]);
    });

    describe('excludes invoices that cannot be assigned', () => {
      const exclusions: [
        string,
        (invoice: { id: string }) => Promise<unknown>,
      ][] = [
        [
          'another legal entity',
          async (invoice) => {
            const entity = await prisma.legalEntity.create({
              data: {
                tenant_id: fixture.ownership.tenant_id,
                name: 'Other Entity',
                country_iso: 'AT',
              },
            });
            const site = await prisma.site.create({
              data: {
                tenant_id: fixture.ownership.tenant_id,
                legal_entity_id: entity.id,
                name: 'Other',
                code: 'OTHER-LE',
              },
            });
            const member = await prisma.tenantMember.findFirstOrThrow({
              where: {
                tenant_id: fixture.ownership.tenant_id,
                role: 'ADMIN',
                is_active: true,
              },
            });
            await prisma.siteMembership.create({
              data: {
                tenant_id: fixture.ownership.tenant_id,
                user_id: member.user_id,
                site_id: site.id,
              },
            });
            return prisma.invoice.update({
              where: { id: invoice.id },
              data: { legal_entity_id: entity.id, site_id: site.id },
            });
          },
        ],
        [
          'a site the user does not belong to',
          async (invoice) => {
            const site = await prisma.site.create({
              data: {
                tenant_id: fixture.ownership.tenant_id,
                legal_entity_id: fixture.ownership.legal_entity_id,
                name: 'Foreign site',
                code: 'OTHER-SITE',
              },
            });
            return prisma.invoice.update({
              where: { id: invoice.id },
              data: { site_id: site.id },
            });
          },
        ],
        [
          'a non-EUR currency',
          (invoice) =>
            prisma.invoice.update({
              where: { id: invoice.id },
              data: { currency: 'USD' },
            }),
        ],
        [
          'DRAFT status',
          (invoice) =>
            prisma.invoice.update({
              where: { id: invoice.id },
              data: { status: 'DRAFT' },
            }),
        ],
        [
          'PAID status',
          (invoice) =>
            prisma.invoice.update({
              where: { id: invoice.id },
              data: { status: 'PAID' },
            }),
        ],
        [
          'an outstanding amount of zero',
          async (invoice) => {
            await confirm(
              (await fixture.transfer('paid in full')).id,
              invoice.id,
            ).expect(200);
          },
        ],
      ];

      it.each(exclusions)('%s', async (label, mutate) => {
        const number = `RE-EXCL-${label.replace(/\W+/g, '-').toUpperCase()}`;
        const invoice = await fixture.invoice(number);
        const control = await fixture.invoice(`${number}-OK`);
        await mutate(invoice);
        const transfer = await fixture.transfer('Sonstiges', 20);
        const response = await search(transfer.id, number).expect(200);
        expect(candidateIds(response.body)).toEqual([control.id]);
      });

      it('another tenant', async () => {
        const other = await createTestTenant(base, 'bank-candidates-other');
        const otherFixture = await bankFixture(
          createTenantAwarePrisma(base, other.tenantId),
          other.tenantId,
        );
        await otherFixture.invoice('RE-EXCL-TENANT');
        const own = await fixture.invoice('RE-EXCL-TENANT-OWN');
        const transfer = await fixture.transfer('Sonstiges', 20);
        const response = await search(transfer.id, 'RE-EXCL-TENANT').expect(
          200,
        );
        expect(candidateIds(response.body)).toEqual([own.id]);
      });
    });

    it('undoes a manual confirmation so the invoice is open again', async () => {
      const invoice = await fixture.invoice('RE-CAND-UNDO');
      const transfer = await fixture.transfer('Sonstiges', 200);
      const confirmed = await confirmManual(transfer.id, invoice.id);
      const allocationId = (confirmed.body as { allocations: { id: string }[] })
        .allocations[0].id;
      await undo(transfer.id, confirmed.body.version, allocationId).expect(200);
      expect(await invoiceState(invoice.id)).toEqual({
        status: 'ISSUED',
        payments: [{ status: 'REVERSED' }],
      });
      const again = await search(transfer.id, 'RE-CAND-UNDO').expect(200);
      expect(again.body.data[0]).toMatchObject({
        invoiceId: invoice.id,
        outstandingAmount: '120.00',
      });
    });

    it('returns an empty list for a blank query or an unknown number', async () => {
      const transfer = await fixture.transfer('Leer', 10);
      expect((await search(transfer.id, '  ').expect(200)).body.data).toEqual(
        [],
      );
      expect(
        (await search(transfer.id, 'RE-DOES-NOT-EXIST').expect(200)).body.data,
      ).toEqual([]);
    });

    it('rejects non-admin members with 403', async () => {
      const transfer = await fixture.transfer('RE-CAND-ROLE', 10);
      await search(transfer.id, 'RE', sales).expect(403);
    });
  });

  it('excludes a legacy open item even when its reference and amount match', async () => {
    const source = {
      tenant_id: fixture.ownership.tenant_id,
      source_system: 'synthetic',
    };
    const { run, job } = await seedLegacyOpenItemImport(prisma, source, {
      legal_entity_id: fixture.ownership.legal_entity_id,
      cutover_date: fixture.date,
    });
    const legacy = await prisma.legacyDocument.create({
      data: {
        ...fixture.ownership,
        ...source,
        site_id: fixture.site.id,
        external_id: 'legacy-open',
        migration_run_id: run.id,
        doc_type: 'OPEN_ITEM',
        origin: 'PRIOR_SYSTEM',
        doc_no: 'LEGACY-MATCH',
        doc_date: fixture.date,
        currency: 'EUR',
        net_total: 90,
        vat_total: 10,
        gross_total: 100,
        remaining_amount: 100,
        payload_json: {},
        payload_sha256: '0'.repeat(64),
        retain_until: fixture.date,
        import_job_id: job.id,
      },
    });
    const transfer = await fixture.transfer('LEGACY-MATCH', 100);
    const result = await listSuggestions(transfer.id).expect(200);
    expect(result.body.data).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ invoiceId: legacy.id }),
      ]),
    );
    expect(result.body.data).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ invoiceNumber: legacy.doc_no }),
      ]),
    );
  });

  describe('return debit (AUT-2912)', () => {
    /** A matched credit for the invoice plus the bank's return debit of the same amount. */
    async function paidAndReturned(number: string, amount = 120) {
      const invoice = await fixture.invoice(number, amount);
      const credit = await fixture.transfer(`Payment ${number}`, amount);
      await request(app.getHttpServer())
        .post(`${path(credit.id)}/confirm`)
        .set('Authorization', admin)
        .send({ invoiceId: invoice.id, transactionVersion: 1 })
        .expect(200);
      const debit = await returnDebitRow(amount, `RETURN-${number}`, {
        reference_text: `RUECKLASTSCHRIFT ${number} mangels Deckung`,
      });
      return { invoice, credit, debit };
    }

    async function returnDebitRow(
      amount: number,
      bankRef: string,
      extra: { reference_text?: string } = {},
    ) {
      const statement = await prisma.bankStatementImport.findFirstOrThrow({
        where: { ...fixture.ownership },
      });
      return prisma.bankTransaction.create({
        data: {
          ...fixture.ownership,
          import_id: statement.id,
          receiving_iban: fixture.receivingIban,
          booking_date: fixture.date,
          amount,
          currency: 'EUR',
          is_credit: false,
          is_return_debit: true,
          bank_ref: bankRef,
          ...extra,
        },
      });
    }

    async function ignoredCredits(): Promise<Array<{ id: string }>> {
      const list = await request(app.getHttpServer())
        .get(
          '/api/bank-reconciliation/transactions?status=IGNORED&direction=CREDIT&limit=50',
        )
        .set('Authorization', admin)
        .expect(200);
      return list.body.data;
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
      const { invoice, credit, debit } =
        await paidAndReturned('RE-RET-CONFIRM');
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
      expect(reopened.payments.map(({ status }) => status)).toEqual([
        'REVERSED',
      ]);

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

    it('refuses to restore a payment that a return debit took back', async () => {
      const { credit, debit } = await paidAndReturned('RE-RET-RESTORE');
      await confirmReturn(debit.id, credit.id).expect(200);
      const settled = await prisma.bankTransaction.findFirstOrThrow({
        where: { ...fixture.ownership, id: credit.id },
      });
      expect(settled.status).toBe('IGNORED');
      await undo(credit.id, settled.version).expect(409);
      const after = await prisma.bankTransaction.findFirstOrThrow({
        where: { ...fixture.ownership, id: credit.id },
      });
      expect(after.status).toBe('IGNORED');
      expect(
        (await ignoredCredits()).find(({ id }) => id === credit.id),
      ).toMatchObject({ ignored_return_debit_id: debit.id });
    });

    it('ignores a return debit without a matching payment and restores it', async () => {
      const debit = await returnDebitRow(77, 'RETURN-NO-MATCH');
      const ignored = await request(app.getHttpServer())
        .post(`${path(debit.id)}/ignore`)
        .set('Authorization', admin)
        .send({ expectedVersion: 1, reason: 'Bankkorrektur' })
        .expect(200);
      expect(ignored.body.status).toBe('IGNORED');
      expect(
        (await ignoredCredits()).find(({ id }) => id === debit.id),
      ).toMatchObject({ ignored_reason: 'Bankkorrektur' });
      const restored = await undo(debit.id, ignored.body.version).expect(200);
      expect(restored.body.status).toBe('UNMATCHED');
    });

    it('refuses roles without bank access (403)', async () => {
      const { credit, debit } = await paidAndReturned('RE-RET-ROLE');
      await returnSuggestions(debit.id, tech).expect(403);
      await confirmReturn(debit.id, credit.id, 1, tech).expect(403);
    });
  });
});
