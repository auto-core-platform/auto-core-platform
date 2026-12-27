import type { INestApplication } from '@nestjs/common';
import { PaymentMethod, PaymentStatus, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  addDays,
  viennaToday,
} from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const BASE = '/api/finance/payment-journal';

type Row = {
  id: string;
  kind: string;
  date: string;
  valueDate: string;
  invoiceNumber: string;
  customerName: string;
  method: string;
  amount: string;
  countsAsMoney: boolean;
  reversed: boolean;
  reference: string | null;
  receiptNumber: string | null;
  userName: string | null;
};

describe('Payment journal API (e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let admin: string;
  let otherAdmin: string;
  let today: string;
  let invoiceId: string;
  const roles: Record<string, string> = {};

  const day = (daysAgo: number) => addDays(today, -daysAgo);
  /** Midday: the same calendar day in Vienna and UTC. */
  const noon = (daysAgo: number) => new Date(`${day(daysAgo)}T12:00:00.000Z`);
  const dateOnly = (daysAgo: number) =>
    new Date(`${day(daysAgo)}T00:00:00.000Z`);

  const pay = (
    method: PaymentMethod,
    amount: number,
    daysAgo: number,
    extra: Partial<Prisma.PaymentUncheckedCreateInput> = {},
  ) =>
    prisma.payment.create({
      data: {
        ...fixture.ownership,
        site_id: fixture.site.id,
        invoice_id: invoiceId,
        status: PaymentStatus.SETTLED,
        method,
        amount,
        currency: 'EUR',
        idempotency_key: `journal:${randomUUID()}`,
        request_hash: 'journal-hash',
        createdAt: noon(daysAgo),
        ...extra,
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

  const on = (daysAgo: number) => ({ from: day(daysAgo), to: day(daysAgo) });
  const rows = async (query: Record<string, unknown>) =>
    (await get('', { limit: 100, ...query }).expect(200)).body.data as Row[];
  const summary = async (query: Record<string, unknown>) =>
    (await get('/summary', query).expect(200)).body as {
      entryCount: number;
      totals: Record<string, string>[];
      sites: { id: string; name: string }[];
    };

  beforeAll(async () => {
    app = await createE2eApp();
    base = app.get(PrismaService);
    today = viennaToday();
    tenant = await createTestTenant(base, 'aut4416-journal');
    const other = await createTestTenant(base, 'aut4416-other');
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    fixture = await bankFixture(prisma, tenant.tenantId);
    invoiceId = (await fixture.invoice('RE-JRN-1', 1000)).id;
    const auth = app.get(AuthService);
    admin = `Bearer ${createTestAuthToken(auth, tenant)}`;
    otherAdmin = `Bearer ${createTestAuthToken(auth, other)}`;
    for (const role of ['OWNER', 'ACCOUNTING', 'SALES', 'TECH'] as const) {
      const uid = `journal-${role}-${tenant.tenantId}`;
      const email = `${role.toLowerCase()}-${tenant.tenantId}@journal.test`;
      const user = await base.user.create({
        data: {
          firebaseUid: uid,
          email,
          active_tenant_id: tenant.tenantId,
          memberships: {
            create: { tenant_id: tenant.tenantId, role, is_active: true },
          },
        },
        select: { id: true },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: user.id,
          site_id: fixture.site.id,
          is_active: true,
        },
      });
      roles[role] = `Bearer ${createTestAuthToken(auth, tenant, {
        sub: uid,
        email,
        role,
      })}`;
    }
  });

  afterAll(async () => teardownTestApp(app, base));

  it('totals per type and in total with a reversal, a payout and an offset, for the whole filter and not only the loaded page', async () => {
    await pay(PaymentMethod.CASH, 100, 10, {
      status: PaymentStatus.SETTLED_EXTERNAL,
      external_receipt_number: 'KASSA-77',
    });
    await pay(PaymentMethod.CARD, 50, 10);
    await pay(PaymentMethod.BANK_TRANSFER, 200, 10, {
      transfer_reference: 'RE-JRN-1 Danke',
    });
    await pay(PaymentMethod.CARD, 30, 10, {
      status: PaymentStatus.REVERSED,
      reversed_at: noon(10),
    });
    await pay(PaymentMethod.CREDIT_REFUND, -20, 10);
    const group = randomUUID();
    await pay(PaymentMethod.CREDIT_OFFSET, -40, 10, {
      credit_offset_group_id: group,
    });
    await pay(PaymentMethod.CREDIT_OFFSET, 40, 10, {
      credit_offset_group_id: group,
    });
    // Never taken: none of them belongs in the journal.
    for (const status of [
      PaymentStatus.PENDING,
      PaymentStatus.UNKNOWN,
      PaymentStatus.REJECTED,
    ]) {
      await pay(PaymentMethod.CARD, 999, 10, { status });
    }

    const result = await summary(on(10));
    expect(result.entryCount).toBe(8);
    expect(result.totals).toEqual([
      {
        currency: 'EUR',
        cash: '100.00',
        card: '50.00',
        bankTransfer: '200.00',
        payout: '-20.00',
        total: '330.00',
        offset: '40.00',
      },
    ]);

    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = (await get('', { ...on(10), limit: 3, cursor }).expect(200))
        .body as {
        data: Row[];
        meta: { nextCursor: string | null; hasNextPage: boolean };
      };
      expect(page.data.length).toBeLessThanOrEqual(3);
      ids.push(...page.data.map((row) => row.id));
      cursor = page.meta.nextCursor ?? undefined;
    } while (cursor);
    expect(new Set(ids).size).toBe(8);

    const list = await rows(on(10));
    const reversal = list.find((row) => row.kind === 'REVERSAL');
    expect(reversal).toMatchObject({ amount: '-30.00', method: 'CARD' });
    expect(list.filter((row) => row.reversed)).toHaveLength(1);
    expect(list.filter((row) => row.method === 'CREDIT_OFFSET')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ countsAsMoney: false }),
      ]),
    );
    expect(list.find((row) => row.method === 'CASH')).toMatchObject({
      invoiceNumber: 'RE-JRN-1',
      customerName: 'Max Muster',
      receiptNumber: 'KASSA-77',
      countsAsMoney: true,
    });
  });

  it('keeps a reversed payment on its day and deducts it on the day of the reversal', async () => {
    await pay(PaymentMethod.CASH, 75, 15, {
      status: PaymentStatus.REVERSED,
      reversed_at: noon(12),
    });
    expect((await summary(on(15))).totals[0]).toMatchObject({ total: '75.00' });
    expect((await summary(on(12))).totals[0]).toMatchObject({
      total: '-75.00',
    });
    expect(
      (await summary({ from: day(15), to: day(12) })).totals[0],
    ).toMatchObject({ total: '0.00' });
  });

  it('filters a transfer by the day of recording or by its value date', async () => {
    await pay(PaymentMethod.BANK_TRANSFER, 310, 40, {
      transfer_date: dateOnly(44),
    });
    expect(await rows(on(40))).toHaveLength(1);
    expect(await rows(on(44))).toHaveLength(0);
    expect(await rows({ ...on(44), dateBasis: 'value' })).toEqual([
      expect.objectContaining({ amount: '310.00', valueDate: day(44) }),
    ]);
    expect(await rows({ ...on(40), dateBasis: 'value' })).toHaveLength(0);
  });

  it('filters by type and defaults the period to today', async () => {
    await pay(PaymentMethod.CARD, 12, 0, { createdAt: new Date() });
    await pay(PaymentMethod.CASH, 13, 0, { createdAt: new Date() });
    expect(await rows({ method: 'CARD' })).toEqual([
      expect.objectContaining({ amount: '12.00', method: 'CARD' }),
    ]);
    expect((await summary({})).totals[0]).toMatchObject({ total: '25.00' });
  });

  it('answers an empty period with no rows and zero totals', async () => {
    const result = await summary(on(300));
    expect(await rows(on(300))).toEqual([]);
    expect(result.entryCount).toBe(0);
    expect(result.totals[0]).toMatchObject({ total: '0.00', cash: '0.00' });
  });

  it('exports the whole filter as CSV with numbers and dates a spreadsheet reads', async () => {
    await pay(PaymentMethod.CREDIT_REFUND, -1234.5, 50);
    const response = await get('/export.csv', on(50)).expect(200);
    expect(response.headers['content-disposition']).toContain(
      'zahlungsjournal.csv',
    );
    const [header, line] = response.text.replace('\uFEFF', '').split('\r\n');
    expect(header.startsWith('Datum;Erfasst am;Wertstellung;')).toBe(true);
    const [year, month, date] = day(50).split('-');
    expect(
      line.startsWith(`${date}.${month}.${year};${date}.${month}.${year};`),
    ).toBe(true);
    expect(line).toContain(';Auszahlung Guthaben (nicht erfasst);Zahlung;-1234,50;EUR;ja;');
  });

  it.each(['', '/summary', '/export.csv'])(
    'role matrix %s: owner, admin and accounting read, sales and tech get 403',
    async (path) => {
      for (const auth of [admin, roles.OWNER, roles.ACCOUNTING]) {
        await get(path, {}, auth).expect(200);
      }
      for (const auth of [roles.SALES, roles.TECH]) {
        await get(path, {}, auth).expect(403);
      }
    },
  );

  it('shows only payments of the sites the caller is a member of, and only of the own tenant', async () => {
    const closed = await prisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: fixture.site.legal_entity_id,
        code: 'OTHER',
        name: 'Other site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    await pay(PaymentMethod.CASH, 500, 60, { site_id: closed.id });
    expect(await rows(on(60))).toEqual([]);
    await get('', { ...on(60), siteId: closed.id }).expect(404);
    await get('/export.csv', { siteId: closed.id }).expect(404);
    expect(await rows({ ...on(10), siteId: fixture.site.id })).toHaveLength(8);
    expect((await summary(on(60))).sites.map((site) => site.id)).toEqual([
      fixture.site.id,
    ]);
    const foreign = await get('', on(10), otherAdmin).expect(200);
    expect(foreign.body.data).toEqual([]);
    await get('', { siteId: fixture.site.id }, otherAdmin).expect(404);
  });

  it('narrows list, totals and CSV to the chosen site for a member of two sites', async () => {
    const second = await prisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: fixture.site.legal_entity_id,
        code: 'SECOND',
        name: 'Second site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    const member = await base.user.findFirstOrThrow({
      where: { firebaseUid: `journal-ACCOUNTING-${tenant.tenantId}` },
      select: { id: true },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: member.id,
        site_id: second.id,
        is_active: true,
      },
    });
    await pay(PaymentMethod.CARD, 11, 70);
    await pay(PaymentMethod.CARD, 22, 70, { site_id: second.id });

    const read = async (siteId?: string) => {
      const query = { ...on(70), ...(siteId ? { siteId } : {}) };
      const [list, totals, csv] = await Promise.all(
        ['', '/summary', '/export.csv'].map((path) =>
          get(path, query, roles.ACCOUNTING).expect(200),
        ),
      );
      return {
        rows: (list.body as { data: Row[] }).data.map((row) => row.amount),
        total: (totals.body as { totals: { total: string }[] }).totals[0].total,
        csvLines: csv.text.trim().split('\r\n').length - 1,
      };
    };

    const all = await read();
    expect(all.rows.sort()).toEqual(['11.00', '22.00']);
    expect(all).toMatchObject({ total: '33.00', csvLines: 2 });
    expect(await read(fixture.site.id)).toEqual({
      rows: ['11.00'],
      total: '11.00',
      csvLines: 1,
    });
    expect(await read(second.id)).toEqual({
      rows: ['22.00'],
      total: '22.00',
      csvLines: 1,
    });
  });

  it('rejects a reversed period and a foreign cursor', async () => {
    await get('', { from: day(1), to: day(2) }).expect(400);
    await get('', { cursor: 'nope' }).expect(400);
  });
});
