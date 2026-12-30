import type { INestApplication } from '@nestjs/common';
import {
  CreditNoteStatus,
  PaymentMethod,
  PaymentStatus,
  type InvoiceStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  addDays,
  viennaToday,
} from '../src/finance/receivables/receivables-bucket.js';
import {
  inspectPdf,
  installTypst,
} from '../src/pdf-typst/typst-pdf.spec.support.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Row = {
  id: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  outstanding: string;
  daysOverdue: number;
  bucket: string;
  status: string;
  lastPaymentDate: string | null;
  paymentUnderReview: boolean;
  overpayment: boolean;
  customerCredit: string;
};

const BASE = '/api/finance/receivables';

describe('Receivables API (e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let otherFixture: Awaited<ReturnType<typeof bankFixture>>;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let admin: string;
  let accounting: string;
  let sales: string;
  let otherAdmin: string;
  let privateCustomerId: string;
  let companyCustomerId: string;
  let today: string;
  const seq = { n: 0 };

  /** Instant that is the given Vienna calendar day in both CET and CEST. */
  const dueInstant = (day: string) => new Date(`${day}T12:00:00.000Z`);
  const offsetDay = (offset: number) => addDays(today, -offset);

  const createInvoice = async (
    over: {
      gross?: number;
      overdueDays?: number;
      status?: InvoiceStatus;
      customerId?: string;
      currency?: string;
      due?: Date;
      number?: string;
      fx?: typeof fixture;
    } = {},
  ) => {
    const fx = over.fx ?? fixture;
    seq.n += 1;
    const number = over.number ?? `RE-RCV-${seq.n}`;
    const customerId =
      over.customerId ?? (over.fx ? undefined : privateCustomerId);
    return fx
      .invoice(number, over.gross ?? 100, undefined, 'ISSUED')
      .then((invoice) =>
        createTenantAwarePrisma(base, fx.ownership.tenant_id).invoice.update({
          where: { id: invoice.id },
          data: {
            status: over.status ?? 'ISSUED',
            ...(customerId ? { customer_id: customerId } : {}),
            currency: over.currency ?? 'EUR',
            due_date: over.due ?? dueInstant(offsetDay(over.overdueDays ?? 0)),
          },
        }),
      );
  };

  const pay = (
    invoiceId: string,
    amount: number,
    status: PaymentStatus = PaymentStatus.SETTLED,
    extra: { external_receipt_date?: Date; transfer_date?: Date } = {},
  ) =>
    prisma.payment.create({
      data: {
        ...fixture.ownership,
        site_id: fixture.site.id,
        invoice_id: invoiceId,
        status,
        method: PaymentMethod.CASH,
        amount,
        currency: 'EUR',
        idempotency_key: `rcv:${randomUUID()}`,
        request_hash: 'rcv-hash',
        ...extra,
      },
    });

  const creditNote = (
    invoiceId: string,
    gross: number,
    status: CreditNoteStatus,
  ) =>
    prisma.creditNote.create({
      data: {
        ...fixture.ownership,
        site_id: fixture.site.id,
        original_invoice_id: invoiceId,
        status,
        date: fixture.date,
        reason: 'Receivables fixture',
        total_net: gross,
        total_tax: '0.00',
        total_gross: gross,
      },
    });

  const get = (
    path: string,
    query: Record<string, unknown> = {},
    auth = admin,
  ) =>
    request(app.getHttpServer())
      .get(`${BASE}${path}`)
      .query(query)
      .set('Authorization', auth);

  const rows = async (query: Record<string, unknown> = {}) =>
    (await get('', { limit: 100, ...query }).expect(200)).body.data as Row[];

  const numbers = (list: Row[]) => list.map((row) => row.invoiceNumber);

  beforeAll(async () => {
    installTypst();
    app = await createE2eApp();
    base = app.get(PrismaService);
    today = viennaToday();
    tenant = await createTestTenant(base, 'aut1075-receivables');
    const other = await createTestTenant(base, 'aut1075-other');
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    fixture = await bankFixture(prisma, tenant.tenantId);
    otherFixture = await bankFixture(
      createTenantAwarePrisma(base, other.tenantId),
      other.tenantId,
    );
    privateCustomerId =
      fixture.ownership.tenant_id &&
      (
        await prisma.customer.create({
          data: {
            tenant_id: tenant.tenantId,
            type: 'PRIVATE',
            first_name: 'Erika',
            last_name: 'Privat',
          },
        })
      ).id;
    companyCustomerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenant.tenantId,
          type: 'COMPANY',
          company_name: 'Muster GmbH',
          first_name: 'Max',
          last_name: 'Muster',
        },
      })
    ).id;
    const auth = app.get(AuthService);
    admin = `Bearer ${createTestAuthToken(auth, tenant)}`;
    // createMemberBearer authenticates as the fixture admin (`sub`); re-sign for the member itself.
    const memberBearer = async (role: 'ACCOUNTING' | 'SALES') => {
      await createMemberBearer(base, auth, tenant, role);
      return `Bearer ${createTestAuthToken(auth, tenant, {
        sub: `e2e-${role.toLowerCase()}-${tenant.tenantId}`,
        email: `${role.toLowerCase()}-${tenant.tenantId}@example.com`,
        role,
      })}`;
    };
    accounting = await memberBearer('ACCOUNTING');
    sales = await memberBearer('SALES');
    otherAdmin = `Bearer ${createTestAuthToken(auth, other)}`;
    await fixture.enable(false);
  });

  afterAll(async () => teardownTestApp(app, base));

  it('lists a partly paid invoice with outstanding 700 of 1000 (and last payment date)', async () => {
    const invoice = await createInvoice({ gross: 1000, number: 'RE-RCV-PART' });
    await pay(invoice.id, 300, PaymentStatus.SETTLED, {
      external_receipt_date: new Date(`${offsetDay(40)}T00:00:00.000Z`),
    });
    const row = (await rows()).find((r) => r.invoiceNumber === 'RE-RCV-PART');
    expect(row).toMatchObject({
      outstanding: '700.00',
      status: 'ISSUED',
      lastPaymentDate: offsetDay(40),
      paymentUnderReview: false,
    });
  });

  it('AUT-2640 lastPaymentDate uses the value date of a manual transfer, not the day it was recorded', async () => {
    const invoice = await createInvoice({
      gross: 1000,
      number: 'RE-RCV-TRANSFER',
    });
    await pay(invoice.id, 300, PaymentStatus.SETTLED, {
      transfer_date: new Date(`${offsetDay(40)}T00:00:00.000Z`),
    });
    const row = (await rows()).find(
      (r) => r.invoiceNumber === 'RE-RCV-TRANSFER',
    );
    expect(row).toMatchObject({ lastPaymentDate: offsetDay(40) });
  });

  it('AUT-2542 lastPaymentDate ignores a newer REVERSED payment', async () => {
    const invoice = await createInvoice({ gross: 1000, number: 'RE-RCV-LAST' });
    await pay(invoice.id, 300, PaymentStatus.SETTLED, {
      external_receipt_date: new Date(`${offsetDay(40)}T00:00:00.000Z`),
    });
    await pay(invoice.id, 200, PaymentStatus.REVERSED, {
      external_receipt_date: new Date(`${offsetDay(10)}T00:00:00.000Z`),
    });
    const row = (await rows()).find((r) => r.invoiceNumber === 'RE-RCV-LAST');
    expect(row).toMatchObject({
      outstanding: '700.00',
      lastPaymentDate: offsetDay(40),
    });
  });

  it('hides an invoice fully credited by a finalized credit note; a draft credit note does not count', async () => {
    const credited = await createInvoice({ gross: 1000, number: 'RE-RCV-CN' });
    await creditNote(credited.id, 1000, CreditNoteStatus.FINALIZED);
    const drafted = await createInvoice({
      gross: 1000,
      number: 'RE-RCV-CNDRAFT',
    });
    await creditNote(drafted.id, 1000, CreditNoteStatus.DRAFT);
    const list = await rows();
    expect(numbers(list)).not.toContain('RE-RCV-CN');
    expect(
      list.find((r) => r.invoiceNumber === 'RE-RCV-CNDRAFT'),
    ).toMatchObject({
      outstanding: '1000.00',
    });
  });

  it('AUT-1349 reports customer credit of a paid, fully credited invoice only for the customer filter, tenant-scoped and 403 without permission', async () => {
    const creditCustomer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'PRIVATE',
        first_name: 'Guthaben',
        last_name: 'Kunde',
      },
    });
    const paid = await createInvoice({
      gross: 161.4,
      number: 'RE-RCV-CREDIT',
      customerId: creditCustomer.id,
    });
    await pay(paid.id, 161.4);
    await creditNote(paid.id, 161.4, CreditNoteStatus.FINALIZED);
    const draftOnly = await createInvoice({
      gross: 50,
      number: 'RE-RCV-CREDIT-DRAFT',
      customerId: creditCustomer.id,
    });
    await pay(draftOnly.id, 50);
    await creditNote(draftOnly.id, 50, CreditNoteStatus.DRAFT);

    const summary = (auth: string, customerId: string) =>
      get('/summary', { customerId }, auth);
    const withCustomer = await summary(admin, creditCustomer.id).expect(200);
    expect(withCustomer.body.customerCredit).toBe('161.40');
    const withoutCustomer = await get('/summary').expect(200);
    expect(withoutCustomer.body).not.toHaveProperty('customerCredit');
    // The accounting member has no site membership in the fixture: the credit is limited to the caller's sites.
    const accountingView = await summary(accounting, creditCustomer.id).expect(
      200,
    );
    expect(accountingView.body.customerCredit).toBe('0.00');
    expect((await summary(sales, creditCustomer.id)).status).toBe(403);
    const otherTenant = await summary(otherAdmin, creditCustomer.id);
    expect(otherTenant.body.customerCredit ?? '0.00').toBe('0.00');
  });

  it('lists a FINALIZED invoice (vehicle sale / sales order) and flags pending payments and overpayment', async () => {
    await createInvoice({ status: 'FINALIZED', number: 'RE-RCV-FIN' });
    const pending = await createInvoice({ number: 'RE-RCV-PENDING' });
    await pay(pending.id, 10, PaymentStatus.PENDING);
    const over = await createInvoice({ gross: 100, number: 'RE-RCV-OVER' });
    await pay(over.id, 120);
    const list = await rows();
    expect(list.find((r) => r.invoiceNumber === 'RE-RCV-FIN')).toMatchObject({
      status: 'FINALIZED',
      outstanding: '100.00',
    });
    expect(
      list.find((r) => r.invoiceNumber === 'RE-RCV-PENDING')
        ?.paymentUnderReview,
    ).toBe(true);
    // An overpaid row is a credit row: not in the open list, only under the credit filter.
    expect(numbers(list)).not.toContain('RE-RCV-OVER');
    expect(
      (await rows({ creditOnly: true })).find(
        (r) => r.invoiceNumber === 'RE-RCV-OVER',
      ),
    ).toMatchObject({ overpayment: true, outstanding: '0.00' });
  });

  it('AUT-2660 shows the customer credit after payment and credit note as an amount, not as an open item, and leaves the status alone', async () => {
    const creditCustomer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'PRIVATE',
        first_name: 'Guthaben',
        last_name: 'Zeile',
      },
    });
    const invoice = await createInvoice({
      gross: 288,
      number: 'RE-RCV-GUTHABEN',
      customerId: creditCustomer.id,
    });
    await pay(invoice.id, 250);
    await creditNote(invoice.id, 120, CreditNoteStatus.FINALIZED);

    // Not an open item: absent from the default list and its hit count.
    const defaultList = await get('', {
      limit: 100,
      customerId: creditCustomer.id,
    }).expect(200);
    expect(defaultList.body.data).toEqual([]);
    expect(defaultList.body.meta.totalCount).toBe(0);

    const creditList = await get('', {
      limit: 100,
      customerId: creditCustomer.id,
      creditOnly: true,
    }).expect(200);
    expect(creditList.body.meta.totalCount).toBe(1);
    const row = (creditList.body.data as Row[]).find(
      (r) => r.invoiceNumber === 'RE-RCV-GUTHABEN',
    );
    expect(row).toMatchObject({
      outstanding: '0.00',
      overpayment: true,
      customerCredit: '82.00',
    });

    const summary = (
      await get('/summary', { customerId: creditCustomer.id }).expect(200)
    ).body;
    expect(summary).toMatchObject({
      invoiceCount: 0,
      totalOutstanding: '0.00',
      totalCustomerCredit: '82.00',
      creditInvoiceCount: 1,
    });
    const customers = (
      await get('/customers', { customerId: creditCustomer.id }).expect(200)
    ).body.data;
    expect(customers).toEqual([]);

    const creditRows = await rows({ creditOnly: true });
    expect(creditRows.length).toBeGreaterThan(0);
    expect(creditRows.every((r) => Number(r.customerCredit) > 0)).toBe(true);
    expect(numbers(creditRows)).toContain('RE-RCV-GUTHABEN');
    expect(numbers(creditRows)).not.toContain('RE-RCV-PART');

    const csv = (
      await get('/export.csv', {
        customerId: creditCustomer.id,
        creditOnly: true,
      }).expect(200)
    ).text;
    expect(csv).toContain(';nein;ja;82,00');

    const stored = await prisma.invoice.findFirstOrThrow({
      where: { id: invoice.id, tenant_id: tenant.tenantId },
      select: { status: true },
    });
    expect(stored.status).toBe('ISSUED');
  });

  it('assigns buckets at the boundaries 0/1/30/31/60/61/90/91 days overdue', async () => {
    const expected: Record<number, string> = {
      0: 'NOT_DUE',
      1: 'DAYS_1_30',
      30: 'DAYS_1_30',
      31: 'DAYS_31_60',
      60: 'DAYS_31_60',
      61: 'DAYS_61_90',
      90: 'DAYS_61_90',
      91: 'DAYS_91_PLUS',
    };
    for (const days of Object.keys(expected).map(Number)) {
      await createInvoice({ overdueDays: days, number: `RE-RCV-B${days}` });
    }
    const list = await rows();
    for (const [days, bucket] of Object.entries(expected)) {
      expect(
        list.find((r) => r.invoiceNumber === `RE-RCV-B${days}`),
      ).toMatchObject({
        bucket,
        daysOverdue: Number(days),
      });
    }
  });

  it('treats an invoice due today at 23:30 Vienna as not overdue', async () => {
    // 21:30Z is 22:30 CET / 23:30 CEST: the same Vienna calendar day in both seasons.
    await createInvoice({
      number: 'RE-RCV-LATE',
      due: new Date(`${today}T21:30:00.000Z`),
    });
    expect(
      (await rows()).find((r) => r.invoiceNumber === 'RE-RCV-LATE'),
    ).toMatchObject({
      daysOverdue: 0,
      bucket: 'NOT_DUE',
    });
  });

  it('pages combined filters (overdue only + amount + bucket) to the end with full pages and a matching count', async () => {
    const seeded: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      const invoice = await createInvoice({
        gross: 500 + i,
        overdueDays: 10 + i,
        number: `RE-RCV-PAGE-${i}`,
        customerId: i % 2 ? companyCustomerId : privateCustomerId,
      });
      seeded.push(invoice.id);
    }
    await createInvoice({
      gross: 5,
      overdueDays: 12,
      number: 'RE-RCV-PAGE-SMALL',
    });
    const filter = {
      overdueOnly: true,
      minOutstanding: '500',
      bucket: 'DAYS_1_30',
    };
    const collected: Row[] = [];
    let cursor: string | undefined;
    let pages = 0;
    for (;;) {
      const response = await get('', { ...filter, limit: 3, cursor }).expect(
        200,
      );
      pages += 1;
      expect(response.body.meta.totalCount).toBe(7);
      collected.push(...response.body.data);
      if (response.body.meta.hasNextPage) {
        expect(response.body.data).toHaveLength(3);
        cursor = response.body.meta.nextCursor;
      } else {
        break;
      }
    }
    expect(pages).toBe(3);
    expect(new Set(collected.map((r) => r.id)).size).toBe(7);
    expect(collected.map((r) => r.id).sort()).toEqual([...seeded].sort());
  });

  it('keeps cursor paging stable for every sort and rejects a cursor from another filter', async () => {
    for (const sortField of [
      'dueDate',
      'daysOverdue',
      'outstanding',
      'invoiceNumber',
      'customer',
    ]) {
      for (const sortDirection of ['asc', 'desc']) {
        const all = await rows({ sortField, sortDirection });
        const walked: string[] = [];
        let cursor: string | undefined;
        do {
          const response = await get('', {
            sortField,
            sortDirection,
            limit: 4,
            cursor,
          }).expect(200);
          walked.push(...response.body.data.map((r: Row) => r.id));
          cursor = response.body.meta.nextCursor ?? undefined;
        } while (cursor);
        expect(walked).toEqual(all.map((r) => r.id));
      }
    }
    const first = await get('', { limit: 1 }).expect(200);
    await get('', {
      limit: 1,
      overdueOnly: true,
      cursor: first.body.meta.nextCursor,
    }).expect(400);
    await get('', { sortField: 'customerName' }).expect(400);
  });

  it('AUT-4212 sorts by invoice number and by customer name across pages', async () => {
    const text = new Intl.Collator('de-AT', { numeric: true });
    const named = (values: string[], direction: string) => {
      const sorted = [...values].sort((a, b) => text.compare(a, b));
      return direction === 'asc' ? sorted : sorted.reverse();
    };
    await createInvoice({ number: 'RE-SORT-9' });
    await createInvoice({
      number: 'RE-SORT-10',
      customerId: companyCustomerId,
    });
    for (const sortDirection of ['asc', 'desc']) {
      const byNumber = await rows({
        sortField: 'invoiceNumber',
        sortDirection,
      });
      const numbers = byNumber.map((r) => r.invoiceNumber);
      expect(numbers).toEqual(named(numbers, sortDirection));

      const byCustomer = await rows({ sortField: 'customer', sortDirection });
      const names = byCustomer.map((r) => r.customerName);
      expect(new Set(names).size).toBeGreaterThan(1);
      expect(names).toEqual(named(names, sortDirection));
    }
    const numbers = (await rows({ sortField: 'invoiceNumber' })).map(
      (r) => r.invoiceNumber,
    );
    expect(numbers.indexOf('RE-SORT-9')).toBeLessThan(
      numbers.indexOf('RE-SORT-10'),
    );
  });

  it('filters by customer type, customer and due range', async () => {
    const company = await rows({ customerType: 'COMPANY' });
    expect(company.length).toBeGreaterThan(0);
    expect(company.every((r) => r.customerId === companyCustomerId)).toBe(true);
    const due = await rows({ dueFrom: offsetDay(12), dueTo: offsetDay(12) });
    expect(numbers(due)).toContain('RE-RCV-PAGE-SMALL');
    expect(due.every((r) => r.daysOverdue === 12)).toBe(true);
    const single = await rows({ customerId: companyCustomerId });
    expect(single.every((r) => r.customerId === companyCustomerId)).toBe(true);
  });

  it('AUT-2594: rejects impossible days and a reversed due range, a real filter keeps list and sum equal', async () => {
    const isoDay = (y: number, m: number, d: number) =>
      [y, String(m).padStart(2, '0'), String(d).padStart(2, '0')].join('-');
    for (const day of [
      isoDay(2026, 2, 30),
      isoDay(2026, 4, 31),
      isoDay(2027, 2, 29),
    ]) {
      const invalid = await get('', { dueFrom: day }).expect(400);
      expect(invalid.body.code).toBe('DATE_INVALID');
      await get('/summary', { dueTo: day }).expect(400);
    }
    const reversed = await get('', {
      dueFrom: offsetDay(0),
      dueTo: offsetDay(30),
    }).expect(400);
    expect(reversed.body.code).toBe('DATE_RANGE_REVERSED');

    const window = { dueFrom: offsetDay(30), dueTo: offsetDay(12) };
    const filtered = await rows(window);
    expect(filtered.length).toBeGreaterThan(0);
    expect(
      filtered.every((r) => r.daysOverdue >= 12 && r.daysOverdue <= 30),
    ).toBe(true);
    const summary = (await get('/summary', window).expect(200)).body;
    const listed = filtered
      .filter((r) => !r.overpayment)
      .reduce((sum, r) => sum + Number(r.outstanding), 0);
    expect(Number(summary.totalOutstanding)).toBeCloseTo(listed, 2);
  });

  it('keeps other currencies out of the sums and counts them apart', async () => {
    await createInvoice({ gross: 999, currency: 'CHF', number: 'RE-RCV-CHF' });
    const summary = (await get('/summary').expect(200)).body;
    expect(summary.nonEurInvoiceCount).toBe(1);
    const eurRows = (await rows()).filter(
      (r) => r.invoiceNumber !== 'RE-RCV-CHF',
    );
    const eurTotal = eurRows.reduce((sum, r) => sum + Number(r.outstanding), 0);
    expect(Number(summary.totalOutstanding)).toBeCloseTo(eurTotal, 2);
  });

  it('customer aggregate equals the sum of its invoice rows', async () => {
    // Credit rows (overpayment) are never open items, so the aggregate leaves them out.
    const list = (await rows()).filter(
      (r) => r.invoiceNumber !== 'RE-RCV-CHF' && !r.overpayment,
    );
    const response = await get('/customers', { limit: 100 }).expect(200);
    const byCustomer = new Map<string, { total: number; count: number }>();
    for (const row of list) {
      const entry = byCustomer.get(row.customerId) ?? { total: 0, count: 0 };
      entry.total += Number(row.outstanding);
      entry.count += 1;
      byCustomer.set(row.customerId, entry);
    }
    expect(response.body.data).toHaveLength(byCustomer.size);
    for (const customer of response.body.data) {
      const expected = byCustomer.get(customer.customerId)!;
      expect(Number(customer.openTotal)).toBeCloseTo(expected.total, 2);
      expect(customer.invoiceCount).toBe(expected.count);
      const buckets = Object.values(customer.buckets as Record<string, string>);
      expect(buckets.reduce((s, v) => s + Number(v), 0)).toBeCloseTo(
        expected.total,
        2,
      );
    }
    const totals = response.body.data.map((c: { openTotal: string }) =>
      Number(c.openTotal),
    );
    expect([...totals].sort((a, b) => b - a)).toEqual(totals);
    expect(
      response.body.data.find(
        (c: { customerId: string }) => c.customerId === companyCustomerId,
      ),
    ).toMatchObject({ customerName: 'Muster GmbH', customerType: 'COMPANY' });
  });

  it('pages the customer aggregate by keyset on (sum, customer id)', async () => {
    const all = (await get('/customers', { limit: 100 }).expect(200)).body.data;
    const first = await get('/customers', { limit: 1 }).expect(200);
    expect(first.body.meta.hasNextPage).toBe(true);
    const second = await get('/customers', {
      limit: 1,
      cursor: first.body.meta.nextCursor,
    }).expect(200);
    expect([
      first.body.data[0].customerId,
      second.body.data[0].customerId,
    ]).toEqual(
      all.slice(0, 2).map((c: { customerId: string }) => c.customerId),
    );
  });

  it('list, summary and CSV agree on totals for the same filters', async () => {
    const filter = { overdueOnly: true, minOutstanding: '100' };
    const list = await rows(filter);
    const summary = (await get('/summary', filter).expect(200)).body;
    const csv = (await get('/export.csv', filter).expect(200)).text;
    const listTotal = list
      .filter((r) => r.invoiceNumber !== 'RE-RCV-CHF')
      .reduce((s, r) => s + Number(r.outstanding), 0);
    expect(Number(summary.totalOutstanding)).toBeCloseTo(listTotal, 2);
    expect(summary.referenceDate).toBe(today);
    const lines = csv
      .replace(/^\ufeff/, '')
      .trim()
      .split('\r\n');
    expect(lines).toHaveLength(list.length + 1);
    const csvTotal = lines
      .slice(1)
      .filter((line) => line.split(';')[6] === 'EUR')
      .reduce(
        (s, line) => s + Number(line.split(';')[10].replace(',', '.')),
        0,
      );
    expect(csvTotal).toBeCloseTo(listTotal, 2);
  });

  it('exports a golden CSV: semicolon, UTF-8 BOM, decimal comma', async () => {
    const response = await get('/export.csv', {
      customerId: companyCustomerId,
    }).expect(200);
    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.headers['content-disposition']).toContain(
      'offene-posten.csv',
    );
    expect(response.text.startsWith('\ufeff')).toBe(true);
    const [header, first] = response.text.slice(1).split('\r\n');
    expect(header).toBe(
      'Rechnungsnr.;Rechnungsdatum;Fällig am;Kunde;Rechtsträger;Standort;Währung;Brutto;Gutgeschrieben;Bezahlt;Offen;Tage überfällig;Alter;Letzte Zahlung;Zahlung in Prüfung;Überzahlung;Guthaben',
    );
    expect(first).toMatch(
      /;Muster GmbH;.*;EUR;\d+,\d{2};0,00;0,00;\d+,\d{2};\d+;(?:Nicht fällig|[^;]+ Tage);;nein;nein;0,00$/,
    );
  });

  it('answers empty or 404 for another tenant, legal entity or site', async () => {
    const foreignInvoice = await createInvoice({
      fx: otherFixture,
      number: 'RE-RCV-FOREIGN',
    });
    expect(numbers(await rows())).not.toContain('RE-RCV-FOREIGN');
    const otherRows = (await get('', {}, otherAdmin).expect(200)).body
      .data as Row[];
    expect(otherRows.map((r) => r.id)).toEqual([foreignInvoice.id]);
    await get('', {
      legalEntityId: otherFixture.ownership.legal_entity_id,
    }).expect(404);
    await get('', { siteId: otherFixture.site.id }).expect(404);
    expect(
      (await get('', { customerId: randomUUID() }).expect(200)).body.data,
    ).toEqual([]);
  });

  it('filters by own legal entity and site', async () => {
    const own = await rows({
      legalEntityId: fixture.ownership.legal_entity_id,
      siteId: fixture.site.id,
    });
    expect(own.length).toBeGreaterThan(0);
  });

  it('allows OWNER/ADMIN/ACCOUNTING and answers 403 without finance.receivables.read', async () => {
    for (const path of ['', '/customers', '/summary', '/export.csv']) {
      await get(path, {}, accounting).expect(200);
      const denied = await get(path, {}, sales);
      expect([path, denied.status]).toEqual([path, 403]);
    }
  });

  it('works with dunning and bank reconciliation switched off (no feature flag)', async () => {
    await fixture.enable(false);
    await get('').expect(200);
    await get('/summary').expect(200);
  });

  it('changes the outstanding amount immediately when a bank allocation is confirmed and undone', async () => {
    await fixture.enable(true);
    const invoice = await createInvoice({ gross: 120, number: 'RE-RCV-BANK' });
    const transfer = await fixture.transfer('Payment RE-RCV-BANK', 120);
    const outstanding = async () =>
      (await rows()).find((r) => r.invoiceNumber === 'RE-RCV-BANK')
        ?.outstanding;
    expect(await outstanding()).toBe('120.00');
    await request(app.getHttpServer())
      .post(`/api/bank-reconciliation/transactions/${transfer.id}/confirm`)
      .set('Authorization', admin)
      .send({ invoiceId: invoice.id, transactionVersion: 1 })
      .expect(200);
    expect(await outstanding()).toBeUndefined();
    const after = (await get('', { limit: 100 }).expect(200)).body
      .data as Row[];
    expect(after.some((r) => r.invoiceNumber === 'RE-RCV-BANK')).toBe(false);
    await request(app.getHttpServer())
      .post(`/api/bank-reconciliation/transactions/${transfer.id}/undo`)
      .set('Authorization', admin)
      .send({ expectedVersion: 2 })
      .expect(200);
    expect(await outstanding()).toBe('120.00');
    await fixture.enable(false);
  });

  it('AUT-2932 search by number, customer name and outstanding amount narrows list, customers, summary and CSV', async () => {
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'COMPANY',
        company_name: 'Suchbar Autohaus KG',
        first_name: 'Susi',
        last_name: 'Sucher',
      },
    });
    const first = await createInvoice({
      gross: 1889.28,
      number: 'RE-SEARCH-0017',
      customerId: customer.id,
    });
    await createInvoice({
      gross: 50,
      number: 'RE-SEARCH-0018',
      customerId: customer.id,
    });
    const found = async (search: string) =>
      numbers(await rows({ search })).sort();

    expect(await found('re-search-0017')).toEqual(['RE-SEARCH-0017']);
    expect(await found('suchbar autohaus')).toEqual([
      'RE-SEARCH-0017',
      'RE-SEARCH-0018',
    ]);
    expect(await found('1.889,28')).toEqual(['RE-SEARCH-0017']);
    expect(await found('1889.28')).toEqual(['RE-SEARCH-0017']);
    expect(await found('erika privat 0017')).toEqual([]);
    expect(await found('gibt-es-nicht')).toEqual([]);

    const query = { search: '1.889,28' };
    const list = (await get('', query).expect(200)).body;
    expect(list.meta.totalCount).toBe(1);
    expect((await get('/summary', query).expect(200)).body).toMatchObject({
      totalOutstanding: '1889.28',
      invoiceCount: 1,
    });
    expect((await get('/customers', query).expect(200)).body.data).toEqual([
      expect.objectContaining({
        customerId: customer.id,
        openTotal: '1889.28',
        invoiceCount: 1,
      }),
    ]);
    const csv = (await get('/export.csv', query).expect(200)).text;
    expect(csv).toContain('RE-SEARCH-0017');
    expect(csv).not.toContain('RE-SEARCH-0018');

    // Paid: the amount search follows the outstanding amount, not the gross amount.
    await pay(first.id, 889.28);
    expect(await found('1.889,28')).toEqual([]);
    expect(await found('1.000,00')).toContain('RE-SEARCH-0017');
  });

  it('AUT-2932 search stays inside the tenant, binds the cursor and refuses over-long text and roles without permission', async () => {
    await createInvoice({ fx: otherFixture, number: 'RE-SEARCH-FOREIGN' });
    expect(await rows({ search: 'RE-SEARCH-FOREIGN' })).toEqual([]);
    expect(
      (await get('/summary', { search: 'RE-SEARCH-FOREIGN' }).expect(200)).body
        .invoiceCount,
    ).toBe(0);
    const page = (await get('', { search: 'RE-SEARCH', limit: 1 }).expect(200))
      .body;
    expect(page.meta.nextCursor).toEqual(expect.any(String));
    await get('', {
      search: 'RE-RCV',
      limit: 1,
      cursor: page.meta.nextCursor,
    }).expect(400);
    await get('', { search: 'x'.repeat(201) }).expect(400);
    await get('', { search: 'RE-SEARCH' }, sales).expect(403);
  });

  describe('AUT-4209 mark as disputed or instalments', () => {
    const flag = (id: string, auth = admin) =>
      request(app.getHttpServer())
        .put(`${BASE}/${id}/flag`)
        .set('Authorization', auth);
    const unflag = (id: string, auth = admin) =>
      request(app.getHttpServer())
        .delete(`${BASE}/${id}/flag`)
        .set('Authorization', auth);
    const rowOf = async (id: string) =>
      (await rows()).find((row) => row.id === id);
    const disputed = async () =>
      Number((await get('/summary').expect(200)).body.totalDisputed);

    beforeAll(async () => {
      const { id } = await base.user.findUniqueOrThrow({
        where: { firebaseUid: `e2e-accounting-${tenant.tenantId}` },
        select: { id: true },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: id,
          site_id: fixture.site.id,
          is_active: true,
        },
      });
    });

    it('sets, lists, filters, sums and removes a mark while dunning is off', async () => {
      const invoice = await createInvoice({ gross: 250, overdueDays: 10 });
      const before = await disputed();
      const until = addDays(today, 30);
      const set = await flag(invoice.id, accounting)
        .send({ kind: 'COMPLAINT', note: '  Lackschaden  ', until })
        .expect(200);
      expect(set.body).toEqual({
        kind: 'COMPLAINT',
        note: 'Lackschaden',
        until,
      });
      expect(await rowOf(invoice.id)).toMatchObject({ flag: set.body });
      const filtered = await rows({ flag: 'COMPLAINT' });
      expect(filtered.map((row) => row.id)).toEqual([invoice.id]);
      expect(await rows({ flag: 'INSTALMENT_AGREEMENT' })).toEqual([]);
      expect((await disputed()) - before).toBe(250);

      await unflag(invoice.id, accounting).expect(204);
      expect(await rowOf(invoice.id)).not.toHaveProperty('flag');
      expect(await rows({ flag: 'COMPLAINT' })).toEqual([]);
      expect(await disputed()).toBe(before);
      const audit = await prisma.auditLog.findMany({
        where: {
          tenant_id: tenant.tenantId,
          entity_type: 'InvoiceDunningState',
          source: 'finance.receivables.flag',
        },
      });
      expect(audit).toHaveLength(2);
      expect(JSON.stringify(audit)).not.toContain('Lackschaden');
    });

    it('does not count instalments as disputed and drops a mark after its end date', async () => {
      const invoice = await createInvoice({ gross: 90 });
      const before = await disputed();
      await flag(invoice.id).send({ kind: 'INSTALMENT_AGREEMENT' }).expect(200);
      expect(await disputed()).toBe(before);
      await prisma.invoiceDunningState.updateMany({
        where: { tenant_id: tenant.tenantId, invoice_id: invoice.id },
        data: { block_until: new Date(addDays(today, -1)) },
      });
      expect(await rowOf(invoice.id)).not.toHaveProperty('flag');
    });

    it('refuses a past end date and an unknown kind', async () => {
      const invoice = await createInvoice();
      const past = await flag(invoice.id)
        .send({ kind: 'COMPLAINT', until: addDays(today, -1) })
        .expect(422);
      expect(past.body.code).toBe('RECEIVABLE_FLAG_UNTIL_PAST');
      await flag(invoice.id).send({ kind: 'OTHER' }).expect(400);
      await flag(invoice.id).send({}).expect(400);
      expect(await rowOf(invoice.id)).not.toHaveProperty('flag');
    });

    it('replaces a block for another reason only after confirmation', async () => {
      const invoice = await createInvoice();
      const until = addDays(today, 60);
      await prisma.invoiceDunningState.create({
        data: {
          tenant_id: tenant.tenantId,
          invoice_id: invoice.id,
          blocked: true,
          block_reason: 'OTHER',
          block_until: new Date(until),
        },
      });
      const block = () =>
        prisma.invoiceDunningState.findFirstOrThrow({
          where: { tenant_id: tenant.tenantId, invoice_id: invoice.id },
        });
      const original = {
        blocked: true,
        block_reason: 'OTHER',
        block_until: new Date(until),
      };

      const refused = await flag(invoice.id)
        .send({ kind: 'INSTALMENT_AGREEMENT', until: addDays(today, 5) })
        .expect(409);
      expect(refused.body.code).toBe('RECEIVABLE_FLAG_BLOCK_EXISTS');
      await unflag(invoice.id).expect(204);
      expect(await block()).toMatchObject(original);

      await flag(invoice.id)
        .send({ kind: 'INSTALMENT_AGREEMENT', replaceBlock: true })
        .expect(200);
      expect(await block()).toMatchObject({
        block_reason: 'INSTALMENT_AGREEMENT',
        block_until: null,
      });
    });

    it('marks over an expired block without confirmation', async () => {
      const invoice = await createInvoice();
      await prisma.invoiceDunningState.create({
        data: {
          tenant_id: tenant.tenantId,
          invoice_id: invoice.id,
          blocked: true,
          block_reason: 'OTHER',
          block_until: new Date(addDays(today, -1)),
        },
      });
      await flag(invoice.id).send({ kind: 'COMPLAINT' }).expect(200);
    });

    it('answers 403 without the right and 404 for another tenant', async () => {
      const invoice = await createInvoice();
      await flag(invoice.id, sales).send({ kind: 'COMPLAINT' }).expect(403);
      await unflag(invoice.id, sales).expect(403);
      await flag(invoice.id, otherAdmin)
        .send({ kind: 'COMPLAINT' })
        .expect(404);
      await unflag(invoice.id, otherAdmin).expect(404);
      expect(await rowOf(invoice.id)).not.toHaveProperty('flag');
    });
  });

  describe('AUT-4207 collection calls', () => {
    const record = (
      customerId: string,
      body: Record<string, unknown>,
      auth = accounting,
    ) =>
      request(app.getHttpServer())
        .post(`${BASE}/customers/${customerId}/contacts`)
        .set('Authorization', auth)
        .send(body);

    const createDebtor = async (name: string) => {
      const customer = await prisma.customer.create({
        data: {
          tenant_id: tenant.tenantId,
          type: 'COMPANY',
          company_name: name,
          first_name: 'Max',
          last_name: 'Muster',
          phone: '+43 660 1234567',
          email: 'buchhaltung@example.com',
        },
      });
      await createInvoice({ customerId: customer.id, overdueDays: 10 });
      return customer.id;
    };

    const customerRow = async (
      customerId: string,
      query: Record<string, unknown> = {},
    ) => {
      const res = await get('/customers', { limit: 100, ...query }).expect(200);
      return (res.body.data as Array<{ customerId: string }>).find(
        (row) => row.customerId === customerId,
      );
    };

    it('WHEN a call is recorded THEN the customer row shows phone, e-mail and that latest contact', async () => {
      const customerId = await createDebtor('Anruf GmbH');
      expect(await customerRow(customerId)).toMatchObject({
        phone: '+43 660 1234567',
        email: 'buchhaltung@example.com',
        lastContact: null,
      });

      await record(customerId, { outcome: 'NO_ANSWER' }).expect(201);
      await record(customerId, {
        outcome: 'PAYMENT_PROMISED',
        note: '  zahlt naechste Woche  ',
        followUpOn: addDays(today, 7),
      }).expect(201);

      expect(await customerRow(customerId)).toMatchObject({
        lastContact: {
          outcome: 'PAYMENT_PROMISED',
          note: 'zahlt naechste Woche',
          followUpOn: addDays(today, 7),
        },
      });
    });

    it('WHEN followUpDue is set THEN only customers whose latest contact is due stay in both lists and the sum', async () => {
      const due = await createDebtor('Faellig GmbH');
      const later = await createDebtor('Spaeter GmbH');
      const done = await createDebtor('Erledigt GmbH');
      await record(due, { outcome: 'REACHED', followUpOn: today }).expect(201);
      await record(later, {
        outcome: 'REACHED',
        followUpOn: addDays(today, 3),
      }).expect(201);
      await record(done, { outcome: 'REACHED', followUpOn: today }).expect(201);
      // A newer call without a day closes the open resubmission.
      await record(done, { outcome: 'REACHED' }).expect(201);

      const query = { followUpDue: true, limit: 100 };
      const customers = (await get('/customers', query).expect(200)).body
        .data as Array<{ customerId: string }>;
      expect(customers.map((row) => row.customerId)).toEqual([due]);
      const invoices = await rows({ followUpDue: true });
      expect(invoices.map((row) => row.customerId)).toEqual([due]);
      const summary = await get('/summary', { followUpDue: true }).expect(200);
      expect(summary.body.invoiceCount).toBe(1);
    });

    it('refuses a past day, an unknown or foreign customer and a role without finance access', async () => {
      const customerId = await createDebtor('Grenze GmbH');

      const past = await record(customerId, {
        outcome: 'REACHED',
        followUpOn: addDays(today, -1),
      }).expect(400);
      expect(past.body.code).toBe('RECEIVABLE_CONTACT_FOLLOW_UP_INVALID');
      const unknown = await record(randomUUID(), {
        outcome: 'REACHED',
      }).expect(404);
      expect(unknown.body.code).toBe('RECEIVABLE_CONTACT_CUSTOMER_NOT_FOUND');
      await record(customerId, { outcome: 'REACHED' }, otherAdmin).expect(404);
      await record(customerId, { outcome: 'REACHED' }, sales).expect(403);
      await get('/customers', {}, sales).expect(403);
      expect(
        await prisma.customerCollectionContact.count({
          where: { tenant_id: tenant.tenantId, customer_id: customerId },
        }),
      ).toBe(0);
    });
  });

  describe('AUT-4210 account statement', () => {
    const IBAN = 'AT611904300234573201';
    let customerId: string;
    let secondEntityId: string;

    const statements = async (id: string, auth = admin) =>
      (await get(`/customers/${id}/statements`, {}, auth).expect(200)).body
        .statements as { legalEntityId: string; filename: string }[];

    const statementText = async (legalEntityId: string, auth = admin) => {
      const response = await get(
        `/customers/${customerId}/statement.pdf`,
        { legalEntityId },
        auth,
      )
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200)
        .expect('Content-Type', 'application/pdf');
      const { pages } = await inspectPdf(response.body as Buffer);
      return pages.map((page) => page.text).join(' ');
    };

    const setIban = (id: string, iban: string | null) =>
      prisma.legalEntity.update({
        where: { id },
        data: { iban, bank_name: 'Testbank' },
      });

    beforeAll(async () => {
      customerId = (
        await prisma.customer.create({
          data: {
            tenant_id: tenant.tenantId,
            type: 'COMPANY',
            company_name: 'Auszug GmbH',
            first_name: 'Ada',
            last_name: 'Auszug',
          },
        })
      ).id;
      const part = await createInvoice({
        customerId,
        gross: 1000,
        overdueDays: 5,
        number: 'RE-KA-1',
      });
      await pay(part.id, 300);
      await createInvoice({ customerId, gross: 50, number: 'RE-KA-2' });

      const entity = await prisma.legalEntity.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Zweite GmbH',
          country_iso: 'AT',
          iban: IBAN,
        },
      });
      secondEntityId = entity.id;
      const site = await prisma.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: entity.id,
          code: 'KA2',
          name: 'Standort Zwei',
        },
      });
      const members = await prisma.siteMembership.findMany({
        where: { tenant_id: tenant.tenantId, site_id: fixture.site.id },
        select: { user_id: true },
      });
      await prisma.siteMembership.createMany({
        data: members.map(({ user_id }) => ({
          tenant_id: tenant.tenantId,
          user_id,
          site_id: site.id,
          is_active: true,
        })),
      });
      const other = await createInvoice({
        customerId,
        gross: 80,
        number: 'RE-KA-ZWEI',
      });
      await prisma.invoice.update({
        where: { id: other.id },
        data: { site_id: site.id, legal_entity_id: entity.id },
      });
      await setIban(fixture.ownership.legal_entity_id, IBAN);
    });

    it('AUT-4210 renders one statement per legal entity whose sums add up to the total of the page', async () => {
      const list = await statements(customerId);
      expect(list.map((entry) => entry.legalEntityId).sort()).toEqual(
        [fixture.ownership.legal_entity_id, secondEntityId].sort(),
      );
      const page = (await get('/summary', { customerId }).expect(200)).body;
      expect(page.totalOutstanding).toBe('830.00');

      const main = await statementText(fixture.ownership.legal_entity_id);
      for (const expected of ['Auszug GmbH', 'RE-KA-1', 'RE-KA-2', IBAN]) {
        expect(main).toContain(expected);
      }
      expect(main).toContain('750,00');
      expect(main).not.toContain('RE-KA-ZWEI');

      const second = await statementText(secondEntityId);
      expect(second).toContain('Zweite GmbH');
      expect(second).toContain('RE-KA-ZWEI');
      expect(second).toContain('80,00');
      expect(second).not.toContain('RE-KA-1');
    });

    it('AUT-4210 answers 422 without IBAN, with several statements and no legal entity, and without open items', async () => {
      const path = `/customers/${customerId}/statement.pdf`;
      expect((await get(path).expect(422)).body.code).toBe(
        'RECEIVABLES_STATEMENT_EMPTY',
      );
      await setIban(secondEntityId, null);
      const noIban = await get(path, {
        legalEntityId: secondEntityId,
      }).expect(422);
      expect(noIban.body.code).toBe(
        'RECEIVABLES_STATEMENT_BANK_DETAILS_MISSING',
      );
      await setIban(secondEntityId, IBAN);

      const empty = await prisma.customer.create({
        data: {
          tenant_id: tenant.tenantId,
          first_name: 'Nils',
          last_name: 'Nichts',
        },
      });
      expect(await statements(empty.id)).toEqual([]);
      expect(
        (await get(`/customers/${empty.id}/statement.pdf`).expect(422)).body
          .code,
      ).toBe('RECEIVABLES_STATEMENT_EMPTY');
      await get(`/customers/${randomUUID()}/statements`).expect(404);
    });

    it('AUT-4210 answers 403 without finance.receivables.read and 404 for another tenant', async () => {
      for (const path of ['statements', 'statement.pdf']) {
        await get(`/customers/${customerId}/${path}`, {}, sales).expect(403);
        await get(`/customers/${customerId}/${path}`, {}, otherAdmin).expect(
          404,
        );
      }
    });
  });
});
