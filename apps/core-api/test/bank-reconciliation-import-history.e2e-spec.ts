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
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

function camt053(
  iban: string,
  stmtId: string,
  days: string[],
  period?: { from: string; to: string },
): Buffer {
  const entries = days
    .map(
      (day, i) => `<Ntry><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd>
      <Sts>BOOK</Sts><BookgDt><Dt>${day}</Dt></BookgDt>
      <AcctSvcrRef>${stmtId}-${i}</AcctSvcrRef></Ntry>`,
    )
    .join('');
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Id>${stmtId}</Id>${period ? `<FrToDt><FrDtTm>${period.from}T00:00:00</FrDtTm><ToDtTm>${period.to}T23:59:59</ToDtTm></FrToDt>` : ''}<Acct><Id><IBAN>${iban}</IBAN></Id></Acct>${entries}
</Stmt></BkToCstmrStmt></Document>`,
    'utf8',
  );
}

// Fixture clock: a Monday about two months back, so even day(41) is in the past (AUT-2927).
const base = new Date();
base.setUTCHours(0, 0, 0, 0);
base.setUTCDate(base.getUTCDate() - 60);
base.setUTCDate(base.getUTCDate() - ((base.getUTCDay() + 6) % 7));
const day = (offset: number): string =>
  new Date(base.getTime() + offset * 86_400_000).toISOString().slice(0, 10);

describe('Bank statement import history (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantAId: string;
  let tenantBId: string;
  let ownerHeaderA: string;
  let salesHeaderA: string;
  let accountingHeaderA: string;
  let techHeaderA: string;
  let ownerHeaderB: string;

  const ibanA = 'AT611904300234573201';
  const ibanB = 'AT483200000012345864';

  const importFile = (header: string, file: Buffer) =>
    request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', header)
      .attach('file', file, 'statement.xml')
      .expect(200);

  let seeded: Promise<void> | null = null;
  const seedImports = (): Promise<void> => {
    seeded ??= (async () => {
      await importFile(
        ownerHeaderA,
        camt053(ibanA, 'H-1', [day(0), day(2)], { from: day(0), to: day(4) }),
      );
      await importFile(ownerHeaderA, camt053(ibanA, 'H-2', [day(10), day(11)]));
      await importFile(ownerHeaderB, camt053(ibanB, 'H-B', [day(28)]));
    })();
    return seeded;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    const suffix = Date.now();
    const tenantA = await createTestTenant(basePrisma, `bank-hist-a-${suffix}`);
    const tenantB = await createTestTenant(basePrisma, `bank-hist-b-${suffix}`);
    tenantAId = tenantA.tenantId;
    tenantBId = tenantB.tenantId;
    prismaA = createTenantAwarePrisma(basePrisma, tenantAId);
    prismaB = createTenantAwarePrisma(basePrisma, tenantBId);
    const siteAId = await resolveTestMainSiteId(basePrisma, tenantAId);
    ownerHeaderA = await createSiteMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'OWNER',
      siteAId,
    );
    salesHeaderA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'SALES',
    );
    accountingHeaderA = await createSiteMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'ACCOUNTING',
      siteAId,
    );
    techHeaderA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'TECH',
    );
    ownerHeaderB = `Bearer ${createTestAuthToken(authService, tenantB)}`;

    for (const [tid, db, iban] of [
      [tenantAId, prismaA, ibanA],
      [tenantBId, prismaB, ibanB],
    ] as const) {
      await runWithTenantContext(tid, async () => {
        const entity = await db.legalEntity.findFirstOrThrow({
          where: { tenant_id: tid, is_active: true },
        });
        await db.legalEntity.update({
          where: { id: entity.id },
          data: { iban },
        });
        await db.financeSettings.upsert({
          where: { tenant_id: tid },
          update: { bank_reconciliation_enabled: true },
          create: {
            tenant_id: tid,
            workshop_order_prefix: 'WO-2026-',
            bank_reconciliation_enabled: true,
          },
        });
      });
    }
  });

  afterAll(async () => {
    for (const [tid, db] of [
      [tenantAId, prismaA],
      [tenantBId, prismaB],
    ] as const) {
      if (!db) continue;
      await runWithTenantContext(tid, async () => {
        await db.bankTransaction.deleteMany({ where: { tenant_id: tid } });
        await db.bankStatementImport.deleteMany({ where: { tenant_id: tid } });
      });
    }
    await teardownTestApp(app);
  });

  it('lists the latest import per account with period, gap and tenant scope', async () => {
    const empty = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports/accounts')
      .set('Authorization', ownerHeaderA)
      .expect(200);
    expect(empty.body.data).toEqual([]);

    await seedImports();

    const accounts = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports/accounts')
      .set('Authorization', ownerHeaderA)
      .expect(200);
    expect(accounts.body.data).toHaveLength(1);
    const account = accounts.body.data[0];
    expect(account.receiving_iban).toBe(ibanA);
    expect(account.booked_until).toBe(day(11));
    expect(account.last_import).toMatchObject({
      statement_id: 'H-2',
      booking_from: day(10),
      booking_to: day(11),
      imported_count: 2,
    });
    expect(account.last_import.uploaded_by).toEqual(expect.any(String));
    // H-1 covers day 0-4 by its FrToDt although it only booked days 0 and 2.
    expect(account.gaps).toEqual([{ from: day(5), to: day(9) }]);
  });

  it('pages the import history newest first and filters by account', async () => {
    await seedImports();
    const page1 = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports')
      .query({ limit: 1, receiving_iban: ibanA })
      .set('Authorization', ownerHeaderA)
      .expect(200);
    expect(
      page1.body.data.map((r: { statement_id: string }) => r.statement_id),
    ).toEqual(['H-2']);
    expect(page1.body.meta.hasNextPage).toBe(true);

    const page2 = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports')
      .query({
        limit: 1,
        receiving_iban: ibanA,
        cursor: page1.body.meta.nextCursor,
      })
      .set('Authorization', ownerHeaderA)
      .expect(200);
    expect(page2.body.data[0]).toMatchObject({
      statement_id: 'H-1',
      booking_from: day(0),
      booking_to: day(4),
    });

    const tenantB = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports')
      .set('Authorization', ownerHeaderB)
      .expect(200);
    expect(tenantB.body.data).toHaveLength(1);
    expect(tenantB.body.data[0].statement_id).toBe('H-B');
  });

  it('keeps booked-until and gaps stable when an older statement is uploaded late', async () => {
    // Tenant B starts with one import on day(28); day(29) is the missing statement.
    for (let offset = 30; offset <= 41; offset += 1) {
      await importFile(
        ownerHeaderB,
        camt053(ibanB, `LATE-${offset}`, [day(offset)]),
      );
    }
    await importFile(ownerHeaderB, camt053(ibanB, 'LATE-29', [day(29)]));

    const accounts = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports/accounts')
      .set('Authorization', ownerHeaderB)
      .expect(200);
    const account = accounts.body.data[0];
    expect(account.last_import.statement_id).toBe('LATE-29');
    expect(account.booked_until).toBe(day(41));
    expect(account.gaps).toEqual([]);
  });

  it('stores balances, reports difference and missing statement, per tenant (AUT-2926)', async () => {
    await seedImports();
    const withBalances = (
      stmtId: string,
      date: string,
      opening: string,
      closing: string,
    ): Buffer => {
      const bal = (code: string, amount: string) =>
        `<Bal><Tp><CdOrPrtry><Cd>${code}</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${amount}</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal>`;
      return Buffer.from(
        camt053(ibanA, stmtId, [date])
          .toString('utf8')
          .replace(
            '<Ntry>',
            `${bal('OPBD', opening)}${bal('CLBD', closing)}<Ntry>`,
          ),
        'utf8',
      );
    };

    // 1000 + 10 booked, but the statement closes at 5000.
    const first = await importFile(
      ownerHeaderA,
      withBalances('BAL-1', day(14), '1000.00', '5000.00'),
    );
    expect(first.body).toMatchObject({
      balanceDifference: '3990.00',
      importedCount: 1,
    });
    // Opens at 5200 although the previous statement closed at 5000.
    const second = await importFile(
      ownerHeaderA,
      withBalances('BAL-2', day(15), '5200.00', '5210.00'),
    );
    expect(second.body.balanceDifference).toBe('0.00');

    const accounts = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports/accounts')
      .set('Authorization', ownerHeaderA)
      .expect(200);
    expect(accounts.body.data[0].balance_issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'DIFFERENCE', amount: '3990.00' }),
        expect.objectContaining({
          kind: 'MISSING_STATEMENT',
          amount: '200.00',
          booking_from: day(15),
        }),
      ]),
    );
    expect(accounts.body.data[0].balance_issues).toHaveLength(2);

    // The predecessor is found even when it is outside the page.
    const history = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports')
      .query({ limit: 1, receiving_iban: ibanA })
      .set('Authorization', ownerHeaderA)
      .expect(200);
    expect(history.body.data[0]).toMatchObject({
      statement_id: 'BAL-2',
      opening_balance: '5200.00',
      closing_balance: '5210.00',
      balance_difference: '0.00',
      balance_break: '200.00',
    });

    const otherTenant = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports/accounts')
      .set('Authorization', ownerHeaderB)
      .expect(200);
    expect(otherTenant.body.data[0].balance_issues).toEqual([]);
    expect(otherTenant.body.data[0].last_import).toMatchObject({
      opening_balance: null,
      closing_balance: null,
      balance_break: null,
    });

    // The other tenant covers day 13-16 on the same IBAN: the break stays.
    await runWithTenantContext(tenantBId, async () => {
      await prismaB.legalEntity.updateMany({
        where: { tenant_id: tenantBId, is_active: true },
        data: { iban: ibanA },
      });
    });
    await importFile(
      ownerHeaderB,
      camt053(ibanA, 'B-COVER', [day(14)], { from: day(13), to: day(16) }),
    );
    const unchanged = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports')
      .query({ limit: 1, receiving_iban: ibanA })
      .set('Authorization', ownerHeaderA)
      .expect(200);
    expect(unchanged.body.data[0].balance_break).toBe('200.00');

    // The same upload by the tenant itself covers the days, so no break is left.
    await importFile(
      ownerHeaderA,
      camt053(ibanA, 'A-COVER', [day(14)], { from: day(13), to: day(16) }),
    );
    const covered = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports/accounts')
      .set('Authorization', ownerHeaderA)
      .expect(200);
    expect(covered.body.data[0].balance_issues).toEqual([
      expect.objectContaining({ kind: 'DIFFERENCE', amount: '3990.00' }),
    ]);
  });

  it.each([
    ['ACCOUNTING', 200],
    ['SALES', 403],
    ['TECH', 403],
  ] as const)(
    'answers %s with %i on both endpoints (AUT-1328)',
    async (role, status) => {
      const header = {
        ACCOUNTING: accountingHeaderA,
        SALES: salesHeaderA,
        TECH: techHeaderA,
      }[role];
      for (const path of ['imports', 'imports/accounts']) {
        await request(app.getHttpServer())
          .get(`/api/bank-reconciliation/${path}`)
          .set('Authorization', header)
          .expect(status);
      }
    },
  );
});
