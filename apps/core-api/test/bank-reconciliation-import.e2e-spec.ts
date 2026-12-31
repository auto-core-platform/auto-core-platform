import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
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

function buildCamt053Fixture(params: {
  receivingIban: string;
  statementId: string;
  entries: Array<{
    amount: string;
    currency: string;
    cdtDbtInd: 'CRDT' | 'DBIT';
    bookingDate: string;
    /** Omit for a booking the bank sends without any reference. */
    bankRef?: string;
    /** NtryRef is only unique per statement; AcctSvcrRef is the default. */
    refElement?: 'AcctSvcrRef' | 'NtryRef';
    remitterName?: string;
    remitterIban?: string;
    referenceText?: string;
    /** camt.053 RvslInd: a debit the bank booked as a reversal (returned direct debit). */
    reversal?: boolean;
  }>;
}): Buffer {
  const entryXml = params.entries
    .map(
      (e) => `
      <Ntry>
        <Amt Ccy="${e.currency}">${e.amount}</Amt>
        <CdtDbtInd>${e.cdtDbtInd}</CdtDbtInd>
        ${e.reversal ? '<RvslInd>true</RvslInd>' : ''}
        <Sts>BOOK</Sts>
        <BookgDt><Dt>${e.bookingDate}</Dt></BookgDt>
        ${e.bankRef ? `<${e.refElement ?? 'AcctSvcrRef'}>${e.bankRef}</${e.refElement ?? 'AcctSvcrRef'}>` : ''}
        <NtryDtls>
          <TxDtls>
            <RltdPties>
              ${e.remitterName ? `<Dbtr><Nm>${e.remitterName}</Nm></Dbtr>` : ''}
              ${e.remitterIban ? `<DbtrAcct><Id><IBAN>${e.remitterIban}</IBAN></Id></DbtrAcct>` : ''}
            </RltdPties>
            ${e.referenceText ? `<RmtInf><Ustrd>${e.referenceText}</Ustrd></RmtInf>` : ''}
          </TxDtls>
        </NtryDtls>
      </Ntry>`,
    )
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
  <BkToCstmrStmt>
    <Stmt>
      <Id>${params.statementId}</Id>
      <Acct>
        <Id>
          <IBAN>${params.receivingIban}</IBAN>
        </Id>
      </Acct>
      ${entryXml}
    </Stmt>
  </BkToCstmrStmt>
</Document>`;
  return Buffer.from(xml, 'utf8');
}

describe('Bank Reconciliation Import (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantAId: string;
  let tenantBId: string;
  let legalEntityAId: string;
  let ownerHeaderA: string;
  let salesHeaderA: string;
  let accountingHeaderA: string;
  let techHeaderA: string;
  let ownerHeaderB: string;

  const receivingIbanA = 'AT611904300234573201';
  const receivingIbanB = 'AT483200000012345864';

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
    const tenantA = await createTestTenant(basePrisma, `bank-rec-a-${suffix}`);
    const tenantB = await createTestTenant(basePrisma, `bank-rec-b-${suffix}`);
    tenantAId = tenantA.tenantId;
    tenantBId = tenantB.tenantId;

    prismaA = createTenantAwarePrisma(basePrisma, tenantAId);
    prismaB = createTenantAwarePrisma(basePrisma, tenantBId);

    ownerHeaderA = await createSiteMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'OWNER',
      await resolveTestMainSiteId(basePrisma, tenantA.tenantId),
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
      await resolveTestMainSiteId(basePrisma, tenantA.tenantId),
    );
    techHeaderA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'TECH',
    );
    ownerHeaderB = `Bearer ${createTestAuthToken(authService, tenantB)}`;

    await runWithTenantContext(tenantAId, async () => {
      const entityA = await prismaA.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantAId, is_active: true },
      });
      legalEntityAId = entityA.id;
      await prismaA.legalEntity.update({
        where: { id: entityA.id },
        data: { iban: receivingIbanA },
      });
      await prismaA.financeSettings.upsert({
        where: { tenant_id: tenantAId },
        update: { bank_reconciliation_enabled: false },
        create: {
          tenant_id: tenantAId,
          workshop_order_prefix: 'WO-2026-',
          bank_reconciliation_enabled: false,
        },
      });
    });

    await runWithTenantContext(tenantBId, async () => {
      const entityB = await prismaB.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantBId, is_active: true },
      });
      await prismaB.legalEntity.update({
        where: { id: entityB.id },
        data: { iban: receivingIbanB },
      });
      await prismaB.financeSettings.upsert({
        where: { tenant_id: tenantBId },
        update: { bank_reconciliation_enabled: false },
        create: {
          tenant_id: tenantBId,
          workshop_order_prefix: 'WO-2026-',
          bank_reconciliation_enabled: false,
        },
      });
    });
  });

  afterAll(async () => {
    if (prismaA) {
      await runWithTenantContext(tenantAId, async () => {
        await prismaA.bankTransaction.deleteMany({
          where: { tenant_id: tenantAId },
        });
        await prismaA.bankStatementImport.deleteMany({
          where: { tenant_id: tenantAId },
        });
        await prismaA.legalEntityBankAccount.deleteMany({
          where: { tenant_id: tenantAId },
        });
      });
    }
    if (prismaB) {
      await runWithTenantContext(tenantBId, async () => {
        await prismaB.bankTransaction.deleteMany({
          where: { tenant_id: tenantBId },
        });
        await prismaB.bankStatementImport.deleteMany({
          where: { tenant_id: tenantBId },
        });
      });
    }
    await teardownTestApp(app);
  });

  beforeEach(async () => {
    await runWithTenantContext(tenantAId, async () => {
      await prismaA.bankTransaction.deleteMany({
        where: { tenant_id: tenantAId },
      });
      await prismaA.bankStatementImport.deleteMany({
        where: { tenant_id: tenantAId },
      });
      await prismaA.financeSettings.update({
        where: { tenant_id: tenantAId },
        data: { bank_reconciliation_enabled: false },
      });
    });
  });

  // Scenario 3: WHEN the flag is off THEN import and list return 404
  it('returns 404 on import and list when bank_reconciliation_enabled is false', async () => {
    const fixture = buildCamt053Fixture({
      receivingIban: receivingIbanA,
      statementId: 'STMT-OFF-1',
      entries: [
        {
          amount: '100.00',
          currency: 'EUR',
          cdtDbtInd: 'CRDT',
          bookingDate: new Date().toISOString().slice(0, 10),
          bankRef: 'REF-OFF-1',
        },
      ],
    });

    await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', ownerHeaderA)
      .attach('file', fixture, 'statement.xml')
      .expect(404);

    await request(app.getHttpServer())
      .get('/api/bank-reconciliation/transactions')
      .set('Authorization', ownerHeaderA)
      .expect(404);
  });

  // Scenario 4 & Scenario 1 & Anti-criterion 2:
  // Turn flag on for tenant A only -> tenant B still 404; only credits become UNMATCHED; Invoice/Payment counts unchanged
  it('enables for tenant A only, imports only credits as UNMATCHED, ignores debits, and leaves Invoice/Payment unchanged', async () => {
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', ownerHeaderA)
      .send({ bank_reconciliation_enabled: true })
      .expect(200);

    // Tenant B still has flag off -> 404
    await request(app.getHttpServer())
      .get('/api/bank-reconciliation/transactions')
      .set('Authorization', ownerHeaderB)
      .expect(404);

    // Non-admin in tenant A gets 403 when flag is on
    await request(app.getHttpServer())
      .get('/api/bank-reconciliation/transactions')
      .set('Authorization', salesHeaderA)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/bank-reconciliation/transactions')
      .set('Authorization', techHeaderA)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/bank-reconciliation/transactions')
      .set('Authorization', accountingHeaderA)
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', techHeaderA)
      .attach('file', Buffer.from('<x/>'), 'x.xml')
      .expect(403);

    const [invoiceCountBefore, paymentCountBefore] = await runWithTenantContext(
      tenantAId,
      async () =>
        Promise.all([
          prismaA.invoice.count({ where: { tenant_id: tenantAId } }),
          prismaA.payment.count({ where: { tenant_id: tenantAId } }),
        ]),
    );

    const fixture = buildCamt053Fixture({
      receivingIban: 'AT61 1904 3002 3457 3201',
      statementId: 'STMT-A-001',
      entries: [
        {
          amount: '1250.50',
          currency: 'EUR',
          cdtDbtInd: 'CRDT',
          bookingDate: '2026-11-10',
          bankRef: 'BANK-REF-A-001',
          remitterName: 'Muster GmbH',
          remitterIban: 'DE89370400440532013000',
          referenceText: 'RE-2026-0001',
        },
        {
          amount: '45.00',
          currency: 'EUR',
          cdtDbtInd: 'DBIT',
          bookingDate: '2026-11-11',
          bankRef: 'BANK-REF-A-DEBIT-1',
        },
        {
          amount: '300.00',
          currency: 'CHF',
          cdtDbtInd: 'CRDT',
          bookingDate: '2026-11-12',
          bankRef: 'BANK-REF-A-002',
          remitterName: 'Swiss AG',
          remitterIban: 'CH9300762011623852957',
          referenceText: 'RE-2026-0002',
        },
      ],
    });

    const importRes = await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', ownerHeaderA)
      .attach('file', fixture, 'camt053-a.xml')
      .expect(200);

    expect(importRes.body).toMatchObject({
      legalEntityId: legalEntityAId,
      receivingIban: receivingIbanA,
      totalEntries: 3,
      creditEntries: 2,
      debitEntries: 1,
      importedCount: 3,
      importedCreditCount: 2,
      importedDebitCount: 1,
      duplicateCount: 0,
      deduplicated: false,
    });

    // Only credit lines become UNMATCHED transactions
    const unmatchedRes = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/transactions?status=UNMATCHED&limit=1')
      .set('Authorization', ownerHeaderA)
      .expect(200);

    expect(unmatchedRes.body.data).toHaveLength(1);
    expect(unmatchedRes.body.data[0]).toMatchObject({
      bank_ref: 'BANK-REF-A-002',
      status: 'UNMATCHED',
      is_credit: true,
      non_eur: true,
      currency: 'CHF',
      remitter_iban_last4: '2957',
    });
    expect(unmatchedRes.body.meta.hasNextPage).toBe(true);
    expect(unmatchedRes.body.meta.nextCursor).toBeTruthy();

    const page2Res = await request(app.getHttpServer())
      .get(
        `/api/bank-reconciliation/transactions?status=UNMATCHED&limit=1&cursor=${encodeURIComponent(unmatchedRes.body.meta.nextCursor)}`,
      )
      .set('Authorization', ownerHeaderA)
      .expect(200);

    expect(page2Res.body.data).toHaveLength(1);
    expect(page2Res.body.data[0]).toMatchObject({
      bank_ref: 'BANK-REF-A-001',
      status: 'UNMATCHED',
      is_credit: true,
      non_eur: false,
      currency: 'EUR',
      remitter_iban_last4: '3000',
    });
    expect(page2Res.body.meta.hasNextPage).toBe(false);

    // Anti-criterion: Invoice and Payment counts are unchanged
    const [invoiceCountAfter, paymentCountAfter] = await runWithTenantContext(
      tenantAId,
      async () =>
        Promise.all([
          prismaA.invoice.count({ where: { tenant_id: tenantAId } }),
          prismaA.payment.count({ where: { tenant_id: tenantAId } }),
        ]),
    );
    expect(invoiceCountAfter).toBe(invoiceCountBefore);
    expect(paymentCountAfter).toBe(paymentCountBefore);
  });

  // Scenario 2: WHEN the same file is uploaded again THEN no duplicate transactions exist
  it('deduplicates exact re-uploads and overlapping bank references idempotently', async () => {
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', ownerHeaderA)
      .send({ bank_reconciliation_enabled: true })
      .expect(200);

    const fixture = buildCamt053Fixture({
      receivingIban: 'AT61 1904 3002 3457 3201',
      statementId: 'STMT-A-001',
      entries: [
        {
          amount: '1250.50',
          currency: 'EUR',
          cdtDbtInd: 'CRDT',
          bookingDate: '2026-11-10',
          bankRef: 'BANK-REF-A-001',
          remitterName: 'Muster GmbH',
          remitterIban: 'DE89370400440532013000',
          referenceText: 'RE-2026-0001',
        },
        {
          amount: '45.00',
          currency: 'EUR',
          cdtDbtInd: 'DBIT',
          bookingDate: '2026-11-11',
          bankRef: 'BANK-REF-A-DEBIT-1',
        },
        {
          amount: '300.00',
          currency: 'CHF',
          cdtDbtInd: 'CRDT',
          bookingDate: '2026-11-12',
          bankRef: 'BANK-REF-A-002',
          remitterName: 'Swiss AG',
          remitterIban: 'CH9300762011623852957',
          referenceText: 'RE-2026-0002',
        },
      ],
    });

    const initialRes = await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', ownerHeaderA)
      .attach('file', fixture, 'camt053-a.xml')
      .expect(200);

    expect(initialRes.body).toMatchObject({
      importedCount: 3,
      duplicateCount: 0,
      deduplicated: false,
    });

    const reuploadRes = await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', ownerHeaderA)
      .attach('file', fixture, 'camt053-a.xml')
      .expect(200);

    expect(reuploadRes.body).toMatchObject({
      importedCount: 0,
      importedCreditCount: 0,
      importedDebitCount: 0,
      duplicateCount: 3,
      deduplicated: true,
    });

    // Overlapping statement with one existing ref and one new ref
    const overlapFixture = buildCamt053Fixture({
      receivingIban: receivingIbanA,
      statementId: 'STMT-A-002',
      entries: [
        {
          amount: '1250.50',
          currency: 'EUR',
          cdtDbtInd: 'CRDT',
          bookingDate: '2026-11-10',
          bankRef: 'BANK-REF-A-001',
        },
        {
          amount: '210.00',
          currency: 'EUR',
          cdtDbtInd: 'CRDT',
          bookingDate: '2026-11-13',
          bankRef: 'BANK-REF-A-003',
        },
      ],
    });

    const overlapRes = await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', ownerHeaderA)
      .attach('file', overlapFixture, 'camt053-overlap.xml')
      .expect(200);

    expect(overlapRes.body).toMatchObject({
      importedCount: 1,
      importedCreditCount: 1,
      importedDebitCount: 0,
      duplicateCount: 1,
      deduplicated: false,
    });

    const countAfter = await runWithTenantContext(tenantAId, () =>
      prismaA.bankTransaction.count({
        where: { tenant_id: tenantAId, status: 'UNMATCHED' },
      }),
    );
    expect(countAfter).toBe(3);
  });

  it('imports bookings of two statements that both number NtryRef 1, 2 and keeps re-imports free of duplicates (AUT-2908)', async () => {
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', ownerHeaderA)
      .send({ bank_reconciliation_enabled: true })
      .expect(200);

    const today = viennaToday();
    const dayOffset = (days: number) =>
      new Date(Date.parse(`${today}T00:00:00.000Z`) + days * 86_400_000)
        .toISOString()
        .slice(0, 10);
    const ntry = (bankRef: string, amount: string, bookingDate: string) => ({
      amount,
      currency: 'EUR',
      cdtDbtInd: 'CRDT' as const,
      bookingDate,
      bankRef,
      refElement: 'NtryRef' as const,
      referenceText: `AUT2908 ${amount}`,
    });
    const upload = (entries: ReturnType<typeof ntry>[], name: string) =>
      request(app.getHttpServer())
        .post('/api/bank-reconciliation/imports')
        .set('Authorization', ownerHeaderA)
        .attach(
          'file',
          buildCamt053Fixture({
            receivingIban: receivingIbanA,
            statementId: name,
            entries,
          }),
          `${name}.xml`,
        )
        .expect(200);
    const stored = () =>
      runWithTenantContext(tenantAId, () =>
        prismaA.bankTransaction.findMany({
          where: {
            tenant_id: tenantAId,
            reference_text: { startsWith: 'AUT2908' },
          },
          select: { amount: true },
        }),
      );

    const day1 = [
      ntry('1', '111.00', dayOffset(-3)),
      ntry('2', '222.00', dayOffset(-3)),
    ];
    const day2 = [
      ntry('1', '913.80', dayOffset(-2)),
      ntry('2', '204.00', dayOffset(-2)),
    ];
    expect((await upload(day1, 'AUT2908-D1')).body).toMatchObject({
      importedCount: 2,
      duplicateCount: 0,
    });
    expect((await upload(day2, 'AUT2908-D2')).body).toMatchObject({
      importedCount: 2,
      duplicateCount: 0,
    });
    expect(await stored()).toHaveLength(4);

    // Same reference, different amounts inside one file: nothing is dropped.
    expect(
      (
        await upload(
          [
            ntry('7', '10.00', dayOffset(-1)),
            ntry('7', '20.00', dayOffset(-1)),
          ],
          'AUT2908-D3',
        )
      ).body,
    ).toMatchObject({ importedCount: 2, duplicateCount: 0 });

    // Overlapping statement (different file hash): only the new booking lands.
    expect(
      (await upload([...day2, ntry('3', '5.00', dayOffset(-1))], 'AUT2908-D4'))
        .body,
    ).toMatchObject({ importedCount: 1, duplicateCount: 2 });
    expect(await stored()).toHaveLength(7);
  });

  it('skips future-dated and 0.00 EUR entries, imports the rest and logs counts (AUT-2544)', async () => {
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', ownerHeaderA)
      .send({ bank_reconciliation_enabled: true })
      .expect(200);

    const today = viennaToday();
    const dayOffset = (days: number) =>
      new Date(Date.parse(`${today}T00:00:00.000Z`) + days * 86_400_000)
        .toISOString()
        .slice(0, 10);
    const credit = (
      bankRef: string,
      bookingDate: string,
      amount = '20.00',
    ) => ({
      amount,
      currency: 'EUR',
      cdtDbtInd: 'CRDT' as const,
      bookingDate,
      bankRef,
      referenceText: bankRef,
    });
    const fixture = buildCamt053Fixture({
      receivingIban: receivingIbanA,
      statementId: 'STMT-A-AUT2544',
      entries: [
        credit('AUT2544-YESTERDAY', dayOffset(-1)),
        credit('AUT2544-TODAY', dayOffset(0)),
        credit('AUT2544-TOMORROW', dayOffset(1)),
        credit('AUT2544-FUTURE', dayOffset(2)),
        credit('AUT2544-ZERO', dayOffset(0), '0.00'),
      ],
    });

    const res = await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', ownerHeaderA)
      .attach('file', fixture, 'camt053-aut2544.xml')
      .expect(200);

    expect(res.body).toMatchObject({
      totalEntries: 5,
      importedCount: 3,
      importedCreditCount: 3,
      duplicateCount: 0,
      skippedZeroCount: 1,
      rejectedFutureCount: 1,
      deduplicated: false,
    });
    expect(res.body.warnings).toEqual([
      {
        code: 'future_date',
        entry: 4,
        bankRef: 'AUT2544-FUTURE',
        bookingDate: dayOffset(2),
      },
    ]);

    const stored = await runWithTenantContext(tenantAId, () =>
      prismaA.bankTransaction.findMany({
        where: { tenant_id: tenantAId, import_id: res.body.importId },
        select: { bank_ref: true, amount: true },
      }),
    );
    expect(stored.map((t) => t.bank_ref).sort()).toEqual([
      'AUT2544-TODAY',
      'AUT2544-TOMORROW',
      'AUT2544-YESTERDAY',
    ]);
    expect(stored.some((t) => Number(t.amount) === 0)).toBe(false);

    const history = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/imports')
      .set('Authorization', ownerHeaderA)
      .expect(200);
    expect(
      history.body.data.find((i: { id: string }) => i.id === res.body.importId),
    ).toMatchObject({
      imported_count: 3,
      skipped_zero_count: 1,
      rejected_future_count: 1,
      warnings: [{ code: 'future_date', bankRef: 'AUT2544-FUTURE' }],
    });

    const reupload = await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', ownerHeaderA)
      .attach('file', fixture, 'camt053-aut2544.xml')
      .expect(200);
    expect(reupload.body).toMatchObject({
      deduplicated: true,
      skippedZeroCount: 1,
      rejectedFutureCount: 1,
    });
  });

  it('recovers skipped bookings on a re-upload, without doubles, and counts pending entries (AUT-2927)', async () => {
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', ownerHeaderA)
      .send({ bank_reconciliation_enabled: true })
      .expect(200);

    const today = viennaToday();
    const dayOffset = (days: number) =>
      new Date(Date.parse(`${today}T00:00:00.000Z`) + days * 86_400_000)
        .toISOString()
        .slice(0, 10);
    const credit = (bankRef: string, bookingDate: string) => ({
      amount: '30.00',
      currency: 'EUR',
      cdtDbtInd: 'CRDT' as const,
      bookingDate,
      bankRef,
      referenceText: bankRef,
    });
    const booked = buildCamt053Fixture({
      receivingIban: receivingIbanA,
      statementId: 'STMT-A-AUT2927',
      entries: [
        credit('AUT2927-YESTERDAY', dayOffset(-1)),
        credit('AUT2927-FUTURE', dayOffset(2)),
      ],
    });
    const fixture = Buffer.from(
      booked.toString('utf8').replace(
        '</Stmt>',
        `<Ntry>
          <Amt Ccy="EUR">5.00</Amt>
          <CdtDbtInd>CRDT</CdtDbtInd>
          <Sts>PDNG</Sts>
          <BookgDt><Dt>${today}</Dt></BookgDt>
          <AcctSvcrRef>AUT2927-PENDING</AcctSvcrRef>
        </Ntry></Stmt>`,
      ),
      'utf8',
    );
    const upload = () =>
      request(app.getHttpServer())
        .post('/api/bank-reconciliation/imports')
        .set('Authorization', ownerHeaderA)
        .attach('file', fixture, 'camt053-aut2927.xml')
        .expect(200);
    const historyRow = async (importId: string) => {
      const history = await request(app.getHttpServer())
        .get('/api/bank-reconciliation/imports')
        .set('Authorization', ownerHeaderA)
        .expect(200);
      return history.body.data.find((i: { id: string }) => i.id === importId);
    };
    const storedRefs = async () =>
      (
        await runWithTenantContext(tenantAId, () =>
          prismaA.bankTransaction.findMany({
            where: {
              tenant_id: tenantAId,
              bank_ref: { startsWith: 'AUT2927-' },
            },
            select: { bank_ref: true },
          }),
        )
      )
        .map((t) => t.bank_ref)
        .sort();

    const first = await upload();
    const importId = first.body.importId as string;
    expect(first.body).toMatchObject({
      importedCount: 1,
      rejectedFutureCount: 1,
      skippedPendingCount: 1,
    });
    expect(await historyRow(importId)).toMatchObject({
      skipped_pending_count: 1,
      booking_to: dayOffset(-1),
    });

    // Same day: still future-dated, nothing to recover.
    expect((await upload()).body).toMatchObject({
      deduplicated: true,
      importedCount: 0,
      rejectedFutureCount: 1,
      skippedPendingCount: 1,
    });

    // The next day the booking is within today + 1 day.
    jest.useFakeTimers({
      now: Date.now() + 86_400_000,
      doNotFake: [
        'nextTick',
        'setImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'hrtime',
        'performance',
      ],
    });
    try {
      const recovered = await upload();
      expect(recovered.body).toMatchObject({
        importId,
        deduplicated: false,
        importedCount: 1,
        importedCreditCount: 1,
        duplicateCount: 0,
        rejectedFutureCount: 0,
        warnings: [],
        skippedPendingCount: 1,
      });
      expect(await historyRow(importId)).toMatchObject({
        imported_count: 2,
        duplicate_count: 0,
        rejected_future_count: 0,
        warnings: [],
        booking_to: dayOffset(2),
      });
      expect((await upload()).body).toMatchObject({
        deduplicated: true,
        importedCount: 0,
      });
    } finally {
      jest.useRealTimers();
    }
    expect(await storedRefs()).toEqual(['AUT2927-FUTURE', 'AUT2927-YESTERDAY']);
  });

  it('rejects statements whose receiving IBAN does not match any active legal entity in the tenant', async () => {
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', ownerHeaderA)
      .send({ bank_reconciliation_enabled: true })
      .expect(200);

    const unknownIbanFixture = buildCamt053Fixture({
      receivingIban: 'AT000000000000000000',
      statementId: 'STMT-UNKNOWN',
      entries: [
        {
          amount: '50.00',
          currency: 'EUR',
          cdtDbtInd: 'CRDT',
          bookingDate: '2026-11-10',
          bankRef: 'BANK-REF-UNKNOWN',
        },
      ],
    });

    await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', ownerHeaderA)
      .attach('file', unknownIbanFixture, 'unknown.xml')
      .expect(400)
      .expect((res) => {
        expect(res.body.code).toBe('BANK_STATEMENT_UNKNOWN_ACCOUNT');
        expect(JSON.stringify(res.body)).not.toContain('AT000000000000000000');
      });
  });

  describe('two receiving accounts of one legal entity (AUT-2922)', () => {
    const secondIban = 'AT022050302101023600';
    // Yesterday: never future-dated, whatever the UTC day.
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const credit = (bankRef: string, amount: string) => ({
      amount,
      currency: 'EUR',
      cdtDbtInd: 'CRDT' as const,
      bookingDate: yesterday,
      bankRef,
      remitterName: 'Muster GmbH',
    });
    const importStatement = (iban: string, id: string, ref: string) =>
      request(app.getHttpServer())
        .post('/api/bank-reconciliation/imports')
        .set('Authorization', ownerHeaderA)
        .attach(
          'file',
          buildCamt053Fixture({
            receivingIban: iban,
            statementId: id,
            entries: [credit(ref, '10.00')],
          }),
          `${id}.xml`,
        );

    afterEach(async () => {
      await runWithTenantContext(tenantAId, async () => {
        await prismaA.legalEntityBankAccount.deleteMany({
          where: { tenant_id: tenantAId },
        });
        await prismaA.legalEntity.update({
          where: { id: legalEntityAId },
          data: { iban: receivingIbanA },
        });
      });
    });

    it('imports both accounts, filters the list by account and keeps old rows after the main IBAN changes', async () => {
      await request(app.getHttpServer())
        .patch('/api/finance/settings')
        .set('Authorization', ownerHeaderA)
        .send({ bank_reconciliation_enabled: true })
        .expect(200);

      await importStatement(secondIban, 'S2-before', 'REF-2-1').expect(400);
      await request(app.getHttpServer())
        .post(`/api/legal-entities/${legalEntityAId}/bank-accounts`)
        .set('Authorization', ownerHeaderA)
        .send({ iban: 'at02 2050 3021 0102 3600', label: 'Sparkasse' })
        .expect(201);
      // The invoice IBAN stays the main account.
      const entity = await request(app.getHttpServer())
        .get(`/api/legal-entities/${legalEntityAId}`)
        .set('Authorization', ownerHeaderA)
        .expect(200);
      expect(entity.body.iban).toBe(receivingIbanA);

      await importStatement(receivingIbanA, 'S1', 'REF-1-1').expect(200);
      await importStatement(secondIban, 'S2', 'REF-2-2').expect(200);

      const listed = await request(app.getHttpServer())
        .get('/api/bank-reconciliation/transactions')
        .set('Authorization', ownerHeaderA)
        .query({ status: 'UNMATCHED', receiving_iban: secondIban })
        .expect(200);
      expect(
        listed.body.data.map(
          (row: { receiving_iban: string }) => row.receiving_iban,
        ),
      ).toEqual([secondIban]);

      // The main account (invoices) is replaced: earlier rows stay visible.
      await request(app.getHttpServer())
        .patch(`/api/legal-entities/${legalEntityAId}`)
        .set('Authorization', ownerHeaderA)
        .send({ iban: 'DE89370400440532013000' })
        .expect(200);
      const afterChange = await request(app.getHttpServer())
        .get('/api/bank-reconciliation/transactions')
        .set('Authorization', ownerHeaderA)
        .query({ status: 'UNMATCHED' })
        .expect(200);
      expect(afterChange.body.data).toHaveLength(2);
    });

    it('reports an IBAN of another legal entity when saving, not at import', async () => {
      const other = await runWithTenantContext(tenantAId, async () =>
        prismaA.legalEntity.create({
          data: {
            tenant_id: tenantAId,
            name: 'Other Entity GmbH',
            country_iso: 'AT',
            is_active: true,
            iban: secondIban,
          },
        }),
      );
      try {
        const attempts = [
          () =>
            request(app.getHttpServer()).post(
              `/api/legal-entities/${legalEntityAId}/bank-accounts`,
            ),
          () =>
            request(app.getHttpServer()).patch(
              `/api/legal-entities/${legalEntityAId}`,
            ),
        ];
        for (const attempt of attempts) {
          const res = await attempt()
            .set('Authorization', ownerHeaderA)
            .send({ iban: secondIban })
            .expect(409);
          expect(res.body.code).toBe('LEGAL_ENTITY_IBAN_IN_USE');
        }
      } finally {
        await runWithTenantContext(tenantAId, async () => {
          await prismaA.legalEntity.delete({ where: { id: other.id } });
        });
      }
    });

    it('denies non-admin roles and other tenants', async () => {
      await request(app.getHttpServer())
        .post(`/api/legal-entities/${legalEntityAId}/bank-accounts`)
        .set('Authorization', accountingHeaderA)
        .send({ iban: secondIban })
        .expect(403);
      await request(app.getHttpServer())
        .post(`/api/legal-entities/${legalEntityAId}/bank-accounts`)
        .set('Authorization', ownerHeaderB)
        .send({ iban: secondIban })
        .expect(404);
    });
  });

  describe('rejects unusable files with a specific error code', () => {
    const creditEntry = {
      amount: '50.00',
      currency: 'EUR',
      cdtDbtInd: 'CRDT' as const,
      bookingDate: '2026-11-10',
      bankRef: 'BANK-REF-CODE',
    };

    async function enableReconciliation() {
      await request(app.getHttpServer())
        .patch('/api/finance/settings')
        .set('Authorization', ownerHeaderA)
        .send({ bank_reconciliation_enabled: true })
        .expect(200);
    }

    async function expectImportCode(
      file: Buffer,
      name: string,
      code: string,
    ): Promise<void> {
      await enableReconciliation();
      await request(app.getHttpServer())
        .post('/api/bank-reconciliation/imports')
        .set('Authorization', ownerHeaderA)
        .attach('file', file, name)
        .expect(400)
        .expect((res) => expect(res.body.code).toBe(code));
    }

    it.each([
      ['a CSV export', Buffer.from('Datum;Betrag\nheute;50,00'), 'export.csv'],
      ['a different XML format', Buffer.from('<foo><bar/></foo>'), 'x.xml'],
    ])('BANK_STATEMENT_UNSUPPORTED_FORMAT for %s', (_label, file, name) =>
      expectImportCode(file, name, 'BANK_STATEMENT_UNSUPPORTED_FORMAT'),
    );

    it('BANK_STATEMENT_UNSUPPORTED_ENCODING stores nothing', async () => {
      const xml = buildCamt053Fixture({
        receivingIban: receivingIbanA,
        statementId: 'STMT-KOI8',
        entries: [creditEntry],
      })
        .toString('utf8')
        .replace(/encoding="[^"]*"/, 'encoding="KOI8-R"');
      await expectImportCode(
        Buffer.from(xml),
        'koi8.xml',
        'BANK_STATEMENT_UNSUPPORTED_ENCODING',
      );
      const stored = await runWithTenantContext(tenantAId, async () =>
        Promise.all([
          prismaA.bankStatementImport.count({
            where: { tenant_id: tenantAId },
          }),
          prismaA.bankTransaction.count({ where: { tenant_id: tenantAId } }),
        ]),
      );
      expect(stored).toEqual([0, 0]);
    });

    it('imports an ISO-8859-1 statement with intact umlauts that search finds', async () => {
      await enableReconciliation();
      const xml = buildCamt053Fixture({
        receivingIban: receivingIbanA,
        statementId: 'STMT-LATIN1',
        entries: [
          {
            ...creditEntry,
            remitterName: 'Jürgen Müßig',
            referenceText: 'Räder für Mödling',
          },
        ],
      })
        .toString('utf8')
        .replace('encoding="UTF-8"', 'encoding="ISO-8859-1"');
      await request(app.getHttpServer())
        .post('/api/bank-reconciliation/imports')
        .set('Authorization', ownerHeaderA)
        .attach('file', Buffer.from(xml, 'latin1'), 'latin1.xml')
        .expect(200);

      await request(app.getHttpServer())
        .get('/api/bank-reconciliation/transactions')
        .query({ q: 'Müßig' })
        .set('Authorization', ownerHeaderA)
        .expect(200)
        .expect((res) =>
          expect(res.body.data).toEqual([
            expect.objectContaining({
              remitter_name: 'Jürgen Müßig',
              reference_text: 'Räder für Mödling',
            }),
          ]),
        );
    });

    it.each([
      ['an empty file', Buffer.alloc(0)],
      ['a comment-only XML file', Buffer.from('<!-- nothing -->')],
    ])('BANK_STATEMENT_EMPTY for %s', (_label, file) =>
      expectImportCode(file, 'empty.xml', 'BANK_STATEMENT_EMPTY'),
    );

    it('BANK_STATEMENT_ACCOUNT_MISSING for a statement without account IBAN', () => {
      const xml = buildCamt053Fixture({
        receivingIban: receivingIbanA,
        statementId: 'STMT-NO-IBAN',
        entries: [creditEntry],
      })
        .toString('utf8')
        .replace(/<IBAN>[^<]*<\/IBAN>/, '');
      return expectImportCode(
        Buffer.from(xml, 'utf8'),
        'no-iban.xml',
        'BANK_STATEMENT_ACCOUNT_MISSING',
      );
    });

    it('BANK_STATEMENT_INVALID_ENTRY for a camt.053 credit entry without reference', async () => {
      const xml = buildCamt053Fixture({
        receivingIban: receivingIbanA,
        statementId: 'STMT-NO-REF',
        entries: [creditEntry],
      })
        .toString('utf8')
        .replace(/<AcctSvcrRef>.*<\/AcctSvcrRef>/, '');
      await enableReconciliation();
      await request(app.getHttpServer())
        .post('/api/bank-reconciliation/imports')
        .set('Authorization', ownerHeaderA)
        .attach('file', Buffer.from(xml, 'utf8'), 'no-ref.xml')
        .expect(400)
        .expect((res) => {
          expect(res.body.code).toBe('BANK_STATEMENT_INVALID_ENTRY');
          expect(res.body.entry).toBe('1');
          expect(res.body.field).toBe('REFERENCE');
        });
    });

    describe('BANK_STATEMENT_ACCOUNT_AMBIGUOUS', () => {
      const secondIban = 'AT022050302101023600';
      let secondEntityId: string;

      async function createSecondEntity(iban: string) {
        await runWithTenantContext(tenantAId, async () => {
          const created = await prismaA.legalEntity.create({
            data: {
              tenant_id: tenantAId,
              name: 'Second Entity GmbH',
              country_iso: 'AT',
              is_active: true,
              address_street: 'Ringstraße 1',
              address_zip: '1010',
              address_city: 'Wien',
              tax_number: 'ATU12345678',
              payment_terms_days: 14,
              payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
              iban,
            },
          });
          secondEntityId = created.id;
        });
      }

      afterEach(async () => {
        await runWithTenantContext(tenantAId, async () => {
          await prismaA.legalEntity.delete({ where: { id: secondEntityId } });
        });
      });

      it('when the IBAN matches several active legal entities', async () => {
        await createSecondEntity(receivingIbanA);
        await expectImportCode(
          buildCamt053Fixture({
            receivingIban: receivingIbanA,
            statementId: 'STMT-SHARED',
            entries: [creditEntry],
          }),
          'shared.xml',
          'BANK_STATEMENT_ACCOUNT_AMBIGUOUS',
        );
      });

      it('when one file spans several accounts', async () => {
        await createSecondEntity(secondIban);
        const stmtOf = (iban: string, id: string) =>
          buildCamt053Fixture({
            receivingIban: iban,
            statementId: id,
            entries: [creditEntry],
          })
            .toString('utf8')
            .match(/<Stmt>[\s\S]*<\/Stmt>/)![0];
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt>${stmtOf(receivingIbanA, 'S1')}${stmtOf(secondIban, 'S2')}</BkToCstmrStmt></Document>`;
        await expectImportCode(
          Buffer.from(xml, 'utf8'),
          'multi.xml',
          'BANK_STATEMENT_ACCOUNT_AMBIGUOUS',
        );
      });
    });
  });

  it('fails import when BANK_RECONCILIATION_IBAN_HMAC_SECRET is unset', async () => {
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', ownerHeaderA)
      .send({ bank_reconciliation_enabled: true })
      .expect(200);

    const fixture = buildCamt053Fixture({
      receivingIban: receivingIbanA,
      statementId: 'STMT-NO-SECRET',
      entries: [
        {
          amount: '75.00',
          currency: 'EUR',
          cdtDbtInd: 'CRDT',
          bookingDate: '2026-11-10',
          bankRef: 'BANK-REF-NO-SECRET',
          remitterName: 'Muster GmbH',
          remitterIban: 'DE89370400440532013000',
        },
      ],
    });

    const previousSecret = process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET;
    delete process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET;
    try {
      await request(app.getHttpServer())
        .post('/api/bank-reconciliation/imports')
        .set('Authorization', ownerHeaderA)
        .attach('file', fixture, 'no-secret.xml')
        .expect(500);
    } finally {
      if (previousSecret !== undefined) {
        process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET = previousSecret;
      }
    }
  });

  it('lets ACCOUNTING import a statement (AUT-1328)', async () => {
    await runWithTenantContext(tenantAId, async () => {
      await prismaA.financeSettings.update({
        where: { tenant_id: tenantAId },
        data: { bank_reconciliation_enabled: true },
      });
    });
    const accountingImport = await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', accountingHeaderA)
      .attach(
        'file',
        buildCamt053Fixture({
          receivingIban: 'AT61 1904 3002 3457 3201',
          statementId: 'STMT-A-ACCOUNTING',
          entries: [
            {
              amount: '10.00',
              currency: 'EUR',
              cdtDbtInd: 'DBIT',
              bookingDate: new Date(Date.now() - 86_400_000)
                .toISOString()
                .slice(0, 10),
              bankRef: 'BANK-REF-A-ACCOUNTING',
            },
          ],
        }),
        'camt053-accounting.xml',
      )
      .expect(200);
    expect(accountingImport.body).toMatchObject({
      receivingIban: receivingIbanA,
      importedCount: 1,
    });
  });
  it('imports a returned direct debit as open work and counts it (AUT-2912)', async () => {
    await runWithTenantContext(tenantAId, async () => {
      await prismaA.financeSettings.update({
        where: { tenant_id: tenantAId },
        data: { bank_reconciliation_enabled: true },
      });
    });
    const yesterday = new Date(Date.now() - 86_400_000)
      .toISOString()
      .slice(0, 10);
    const response = await request(app.getHttpServer())
      .post('/api/bank-reconciliation/imports')
      .set('Authorization', ownerHeaderA)
      .attach(
        'file',
        buildCamt053Fixture({
          receivingIban: receivingIbanA,
          statementId: 'STMT-A-RETURN',
          entries: [
            {
              amount: '2734.08',
              currency: 'EUR',
              cdtDbtInd: 'DBIT',
              bookingDate: yesterday,
              bankRef: 'BANK-REF-A-RETURN',
              referenceText: 'RUECKLASTSCHRIFT RE-2026-0017 mangels Deckung',
              reversal: true,
            },
            {
              amount: '12.00',
              currency: 'EUR',
              cdtDbtInd: 'DBIT',
              bookingDate: yesterday,
              bankRef: 'BANK-REF-A-PLAIN-DEBIT',
            },
          ],
        }),
        'camt053-return.xml',
      )
      .expect(200);
    expect(response.body).toMatchObject({
      importedCount: 2,
      importedDebitCount: 1,
      importedReturnDebitCount: 1,
    });

    const open = await request(app.getHttpServer())
      .get('/api/bank-reconciliation/transactions?status=UNMATCHED&limit=50')
      .set('Authorization', ownerHeaderA)
      .expect(200);
    const returned = open.body.data.filter(
      (tx: { is_return_debit: boolean }) => tx.is_return_debit,
    );
    expect(returned).toHaveLength(1);
    expect(returned[0]).toMatchObject({
      status: 'UNMATCHED',
      is_credit: false,
      amount: '2734.08',
      unallocated_amount: '0.00',
    });
    expect(
      open.body.data.some(
        (tx: { bank_ref: string }) => tx.bank_ref === 'BANK-REF-A-PLAIN-DEBIT',
      ),
    ).toBe(false);
  });

  it('keeps debits without bank reference single across overlapping statements and recognises old position keys per tenant (AUT-2929)', async () => {
    for (const [tenantId, prisma] of [
      [tenantAId, prismaA],
      [tenantBId, prismaB],
    ] as const) {
      await runWithTenantContext(tenantId, () =>
        prisma.financeSettings.update({
          where: { tenant_id: tenantId },
          data: { bank_reconciliation_enabled: true },
        }),
      );
    }
    const today = viennaToday();
    const fee = (referenceText: string, amount = '7.90') => ({
      amount,
      currency: 'EUR',
      cdtDbtInd: 'DBIT' as const,
      bookingDate: today,
      referenceText,
    });
    const spesen = fee('AUT2929 Spesen');
    const porto = fee('AUT2929 Porto', '1.20');
    const upload = (
      header: string,
      receivingIban: string,
      name: string,
      entries: ReturnType<typeof fee>[],
    ) =>
      request(app.getHttpServer())
        .post('/api/bank-reconciliation/imports')
        .set('Authorization', header)
        .attach(
          'file',
          buildCamt053Fixture({ receivingIban, statementId: name, entries }),
          `${name}.xml`,
        )
        .expect(200);
    const uploadA = (name: string, entries: ReturnType<typeof fee>[]) =>
      upload(ownerHeaderA, receivingIbanA, name, entries);
    const rows = () =>
      runWithTenantContext(tenantAId, () =>
        prismaA.bankTransaction.findMany({
          where: {
            tenant_id: tenantAId,
            reference_text: { startsWith: 'AUT2929' },
          },
          select: { id: true, reference_text: true },
        }),
      );

    expect((await uploadA('AUT2929-1', [spesen, porto])).body).toMatchObject({
      importedCount: 2,
      duplicateCount: 0,
    });
    // Other order, then another excerpt of the same bookings.
    expect((await uploadA('AUT2929-2', [porto, spesen])).body).toMatchObject({
      importedCount: 0,
      duplicateCount: 2,
    });
    expect((await uploadA('AUT2929-3', [spesen])).body).toMatchObject({
      importedCount: 0,
      duplicateCount: 1,
    });
    // A second, really equal fee of the same day is its own entry.
    expect((await uploadA('AUT2929-4', [spesen, spesen])).body).toMatchObject({
      importedCount: 1,
      duplicateCount: 1,
    });
    expect(await rows()).toHaveLength(3);

    // The stored rows get the keys they had before AUT-2929.
    const stored = await rows();
    await runWithTenantContext(tenantAId, async () => {
      for (const [position, row] of stored.entries()) {
        const amount = row.reference_text?.endsWith('Porto') ? '1.20' : '7.90';
        await prismaA.bankTransaction.update({
          where: { id: row.id, tenant_id: tenantAId },
          data: { bank_ref: `DBIT-${today}-${amount}-EUR-${position}` },
        });
      }
    });
    expect(
      (await uploadA('AUT2929-5', [porto, spesen, spesen])).body,
    ).toMatchObject({ importedCount: 0, duplicateCount: 3 });
    expect(await rows()).toHaveLength(3);

    // The other tenant has none of these bookings yet.
    expect(
      (await upload(ownerHeaderB, receivingIbanB, 'AUT2929-B', [spesen])).body,
    ).toMatchObject({ importedCount: 1, duplicateCount: 0 });
  });
});
