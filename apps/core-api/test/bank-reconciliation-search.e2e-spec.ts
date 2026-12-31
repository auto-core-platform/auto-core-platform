import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createMemberBearer,
  createSiteMemberBearer,
  resolveTestMainSiteId,
  createTenantAwarePrisma,
  createTestTenant,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const RECEIVING_IBAN = 'AT611904300234573201';

/** Booking day relative to the test clock, so the date range test is time-stable. */
function daysAgo(days: number): string {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() - days);
  return day.toISOString().slice(0, 10);
}

const ENTRIES = [
  [
    '250.00',
    daysAgo(1),
    'REF-S-1',
    'Johanna Huber',
    'Anzahlung Auftrag',
    'EUR',
  ],
  ['1250.50', daysAgo(10), 'REF-S-2', 'Muster GmbH', 'RE-2026-0001', 'EUR'],
  ['2076.80', daysAgo(40), 'REF-S-3', 'Huber Bau KG', 'Sammelzahlung', 'EUR'],
  // Foreign-currency credit: listed under Offen, but never part of the EUR open sum.
  ['300.00', daysAgo(2), 'REF-S-4', 'Swiss AG', 'Zahlung Schweiz', 'CHF'],
] as const;

function buildStatement(): Buffer {
  const entries = ENTRIES.map(
    ([amount, date, ref, name, text, currency]) => `
      <Ntry>
        <Amt Ccy="${currency}">${amount}</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>${date}</Dt></BookgDt>
        <AcctSvcrRef>${ref}</AcctSvcrRef>
        <NtryDtls><TxDtls>
          <RltdPties><Dbtr><Nm>${name}</Nm></Dbtr></RltdPties>
          <RmtInf><Ustrd>${text}</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>`,
  ).join('\n');
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
  <Id>STMT-SEARCH-1</Id>
  <Acct><Id><IBAN>${RECEIVING_IBAN}</IBAN></Id></Acct>
  ${entries}
</Stmt></BkToCstmrStmt></Document>`,
    'utf8',
  );
}

describe('Bank Reconciliation search and summary (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prismaA: PrismaService;
  let tenantAId: string;
  let ownerA: string;
  let salesA: string;
  let ownerB: string;

  const get = (path: string, auth: string) =>
    request(app.getHttpServer())
      .get(`/api/bank-reconciliation/${path}`)
      .set('Authorization', auth);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe()).setGlobalPrefix('api');
    await app.init();

    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    const suffix = Date.now();
    const [tenantA, tenantB] = await Promise.all(
      ['a', 'b'].map((tag) =>
        createTestTenant(basePrisma, `bank-srch-${tag}-${suffix}`),
      ),
    );
    tenantAId = tenantA.tenantId;
    prismaA = createTenantAwarePrisma(basePrisma, tenantAId);
    ownerA = await createSiteMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'OWNER',
      await resolveTestMainSiteId(basePrisma, tenantAId),
    );
    salesA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'SALES',
    );
    ownerB = await createSiteMemberBearer(
      basePrisma,
      authService,
      tenantB,
      'OWNER',
      await resolveTestMainSiteId(basePrisma, tenantB.tenantId),
    );

    await runWithTenantContext(tenantAId, async () => {
      const entity = await prismaA.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantAId, is_active: true },
      });
      await prismaA.legalEntity.update({
        where: { id: entity.id },
        data: { iban: RECEIVING_IBAN },
      });
    });
    for (const tenantId of [tenantA.tenantId, tenantB.tenantId]) {
      const tenantPrisma = createTenantAwarePrisma(basePrisma, tenantId);
      await runWithTenantContext(tenantId, () =>
        tenantPrisma.financeSettings.upsert({
          where: { tenant_id: tenantId },
          update: { bank_reconciliation_enabled: false },
          create: {
            tenant_id: tenantId,
            workshop_order_prefix: 'WO-2026-',
            bank_reconciliation_enabled: false,
          },
        }),
      );
    }
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', ownerA)
      .send({ bank_reconciliation_enabled: true })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', ownerA)
      .attach('file', buildStatement(), 'search.xml')
      .expect(200);
  });

  afterAll(async () => {
    if (prismaA) {
      const where = { tenant_id: tenantAId };
      await runWithTenantContext(tenantAId, async () => {
        await prismaA.bankTransaction.deleteMany({ where });
        await prismaA.bankStatementImport.deleteMany({ where });
      });
    }
    await teardownTestApp(app);
  });

  const names = (body: { data: { remitter_name: string }[] }) =>
    body.data.map((row) => row.remitter_name).sort();

  it('finds by name, reference and bank reference', async () => {
    const byName = await get(
      'transactions?status=UNMATCHED&q=huber',
      ownerA,
    ).expect(200);
    expect(names(byName.body)).toEqual(['Huber Bau KG', 'Johanna Huber']);
    const byRef = await get('transactions?q=RE-2026-0001', ownerA).expect(200);
    expect(names(byRef.body)).toEqual(['Muster GmbH']);
    const byBankRef = await get('transactions?q=ref-s-3', ownerA).expect(200);
    expect(names(byBankRef.body)).toEqual(['Huber Bau KG']);
  });

  it('matches an amount exactly, "250" and "250,00" alike', async () => {
    for (const q of ['250', '250,00', 'huber 250']) {
      const res = await get(
        `transactions?q=${encodeURIComponent(q)}`,
        ownerA,
      ).expect(200);
      expect(names(res.body)).toEqual(['Johanna Huber']);
    }
  });

  it('filters by booking date range', async () => {
    const range = `dateFrom=${daysAgo(15)}&dateTo=${daysAgo(0)}`;
    const res = await get(`transactions?${range}`, ownerA).expect(200);
    expect(names(res.body)).toEqual([
      'Johanna Huber',
      'Muster GmbH',
      'Swiss AG',
    ]);
    const summary = await get(`transactions/summary?${range}`, ownerA).expect(
      200,
    );
    expect(summary.body).toMatchObject({ unmatchedCount: 3 });
    await get('transactions?dateFrom=11.2026', ownerA).expect(400);
  });

  it('summary counts and open sum follow the same filters as the list', async () => {
    const all = await get('transactions/summary', ownerA).expect(200);
    expect(all.body).toEqual({
      // The CHF credit is counted and listed, but its 300.00 stays out of the EUR sum.
      unmatchedCount: 4,
      unmatchedOpenAmount: '3577.30',
      matchedCount: 0,
      ignoredCount: 0,
      followUpCount: 0,
      unmatchedForeignCount: 1,
    });
    const filtered = await get('transactions/summary?q=huber', ownerA).expect(
      200,
    );
    expect(filtered.body).toMatchObject({
      unmatchedCount: 2,
      unmatchedOpenAmount: '2326.80',
    });
    // AUT-2920: the foreign booking is named apart, filtered like the count.
    expect(filtered.body).toMatchObject({ unmatchedForeignCount: 0 });
    const swiss = await get('transactions/summary?q=swiss', ownerA).expect(200);
    expect(swiss.body).toMatchObject({
      unmatchedCount: 1,
      unmatchedOpenAmount: '0.00',
      unmatchedForeignCount: 1,
    });
    const empty = await get('transactions/summary?q=nobody', ownerA).expect(
      200,
    );
    expect(empty.body).toMatchObject({
      unmatchedCount: 0,
      unmatchedOpenAmount: '0.00',
    });
  });

  it('counts a partially allocated credit as open and moves it to the matched tab', async () => {
    const where = { tenant_id: tenantAId, bank_ref: 'REF-S-2' };
    const setPartial = (partial: boolean) =>
      runWithTenantContext(tenantAId, () =>
        prismaA.bankTransaction.updateMany({
          where,
          data: partial
            ? { status: 'MATCHED', has_open_remainder: true }
            : { status: 'UNMATCHED', has_open_remainder: false },
        }),
      );
    await setPartial(true);
    try {
      const res = await get('transactions/summary', ownerA).expect(200);
      // No settled payment yet, so the whole amount is still open.
      expect(res.body).toEqual({
        unmatchedCount: 4,
        unmatchedOpenAmount: '3577.30',
        matchedCount: 1,
        ignoredCount: 0,
        followUpCount: 1,
        unmatchedForeignCount: 1,
      });
      const list = await get(
        'transactions?status=UNMATCHED&includePartial=true',
        ownerA,
      ).expect(200);
      expect(names(list.body)).toContain('Muster GmbH');
    } finally {
      await setPartial(false);
    }
  });

  /** While the module is off, its routes answer 404 for tenant B. */
  const enableModuleForTenantB = () =>
    request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', ownerB)
      .send({ bank_reconciliation_enabled: true })
      .expect(200);

  it('AUT-2931: finds the transaction by allocated invoice number, customer, part and rest amount', async () => {
    await enableModuleForTenantB();
    const transfer = await runWithTenantContext(tenantAId, async () => {
      const where = { tenant_id: tenantAId };
      const row = await prismaA.bankTransaction.findFirstOrThrow({
        where: { ...where, bank_ref: 'REF-S-3' },
      });
      const site = await prismaA.site.findFirstOrThrow({ where });
      const customer = await prismaA.customer.create({
        data: { ...where, first_name: 'Zora', last_name: 'Quellmalz' },
      });
      const invoice = await prismaA.invoice.create({
        data: {
          ...where,
          site_id: site.id,
          legal_entity_id: row.legal_entity_id,
          customer_id: customer.id,
          invoice_number: 'RE-SRCH-0076',
          status: 'PAID',
          date: row.booking_date,
          due_date: row.booking_date,
          total_gross: 2040,
          total_net: 1700,
          total_tax: 340,
        },
      });
      await prismaA.payment.create({
        data: {
          ...where,
          site_id: site.id,
          legal_entity_id: row.legal_entity_id,
          invoice_id: invoice.id,
          bank_transaction_id: row.id,
          status: 'SETTLED',
          method: 'BANK_TRANSFER',
          amount: 2040,
          currency: 'EUR',
          idempotency_key: 'aut-2931-search',
          request_hash: 'aut-2931-search',
        },
      });
      await prismaA.bankTransaction.updateMany({
        where: { ...where, id: row.id },
        data: { status: 'MATCHED', has_open_remainder: true },
      });
      return { row, invoice };
    });
    try {
      // 2076.80 paid, 2040.00 allocated, 36.80 left over.
      for (const q of ['RE-SRCH-0076', 'quellmalz zora', '2040,00', '36,80']) {
        const res = await get(
          `transactions?status=MATCHED&q=${encodeURIComponent(q)}`,
          ownerA,
        ).expect(200);
        expect(names(res.body)).toEqual(['Huber Bau KG']);
        const summary = await get(
          `transactions/summary?q=${encodeURIComponent(q)}`,
          ownerA,
        ).expect(200);
        expect(summary.body).toMatchObject({ matchedCount: 1 });
      }
      const miss = await get('transactions?q=RE-SRCH-9999', ownerA).expect(200);
      expect(miss.body.data).toEqual([]);

      const byId = await get(
        `transactions?status=MATCHED&transaction_id=${transfer.row.id}`,
        ownerA,
      ).expect(200);
      expect(names(byId.body)).toEqual(['Huber Bau KG']);
      await get('transactions?transaction_id=nope', ownerA).expect(400);
      await get(
        `transactions?transaction_id=${transfer.row.id}`,
        salesA,
      ).expect(403);
      const foreign = await get(
        `transactions?transaction_id=${transfer.row.id}`,
        ownerB,
      ).expect(200);
      expect(foreign.body.data).toEqual([]);
      const foreignSearch = await get(
        'transactions?q=RE-SRCH-0076',
        ownerB,
      ).expect(200);
      expect(foreignSearch.body.data).toEqual([]);
    } finally {
      await runWithTenantContext(tenantAId, async () => {
        const where = { tenant_id: tenantAId };
        await prismaA.payment.deleteMany({
          where: { ...where, invoice_id: transfer.invoice.id },
        });
        await prismaA.invoice.deleteMany({
          where: { ...where, id: transfer.invoice.id },
        });
        await prismaA.bankTransaction.updateMany({
          where: { ...where, id: transfer.row.id },
          data: { status: 'UNMATCHED', has_open_remainder: false },
        });
      });
    }
  });

  it('is tenant scoped and admin only', async () => {
    await get('transactions/summary', salesA).expect(403);
    await get('transactions?q=huber', salesA).expect(403);
    // With the module on for tenant B, it still sees nothing of tenant A.
    await enableModuleForTenantB();
    const summary = await get('transactions/summary?q=huber', ownerB).expect(
      200,
    );
    expect(summary.body).toEqual({
      unmatchedCount: 0,
      unmatchedOpenAmount: '0.00',
      matchedCount: 0,
      ignoredCount: 0,
      followUpCount: 0,
      unmatchedForeignCount: 0,
    });
    const list = await get('transactions?q=huber', ownerB).expect(200);
    expect(list.body.data).toEqual([]);
  });
});
