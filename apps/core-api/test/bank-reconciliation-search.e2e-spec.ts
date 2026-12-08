import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const RECEIVING_IBAN = 'AT611904300234573201';

const ENTRIES = [
  ['250.00', '2026-11-03', 'REF-S-1', 'Johanna Huber', 'Anzahlung Auftrag'],
  ['1250.50', '2026-11-10', 'REF-S-2', 'Muster GmbH', 'RE-2026-0001'],
  ['2076.80', '2026-10-20', 'REF-S-3', 'Huber Bau KG', 'Sammelzahlung'],
] as const;

function buildStatement(): Buffer {
  const entries = ENTRIES.map(
    ([amount, date, ref, name, text]) => `
      <Ntry>
        <Amt Ccy="EUR">${amount}</Amt>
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
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    const suffix = Date.now();
    const tenantA = await createTestTenant(basePrisma, `bank-srch-a-${suffix}`);
    const tenantB = await createTestTenant(basePrisma, `bank-srch-b-${suffix}`);
    tenantAId = tenantA.tenantId;
    prismaA = createTenantAwarePrisma(basePrisma, tenantAId);
    ownerA = await createMemberBearer(basePrisma, authService, tenantA, 'OWNER');
    salesA = await createMemberBearer(basePrisma, authService, tenantA, 'SALES');
    ownerB = `Bearer ${createTestAuthToken(authService, tenantB)}`;

    await runWithTenantContext(tenantAId, async () => {
      const entity = await prismaA.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantAId, is_active: true },
      });
      await prismaA.legalEntity.update({
        where: { id: entity.id },
        data: { iban: RECEIVING_IBAN },
      });
    });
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
      await runWithTenantContext(tenantAId, async () => {
        await prismaA.bankTransaction.deleteMany({
          where: { tenant_id: tenantAId },
        });
        await prismaA.bankStatementImport.deleteMany({
          where: { tenant_id: tenantAId },
        });
      });
    }
    await teardownTestApp(app);
  });

  const names = (body: { data: { remitter_name: string }[] }) =>
    body.data.map((row) => row.remitter_name).sort();

  it('finds by name, reference and bank reference', async () => {
    const byName = await get('transactions?status=UNMATCHED&q=huber', ownerA).expect(200);
    expect(names(byName.body)).toEqual(['Huber Bau KG', 'Johanna Huber']);
    const byRef = await get('transactions?q=RE-2026-0001', ownerA).expect(200);
    expect(names(byRef.body)).toEqual(['Muster GmbH']);
    const byBankRef = await get('transactions?q=ref-s-3', ownerA).expect(200);
    expect(names(byBankRef.body)).toEqual(['Huber Bau KG']);
  });

  it('matches an amount exactly, "250" and "250,00" alike', async () => {
    for (const q of ['250', '250,00', 'huber 250']) {
      const res = await get(`transactions?q=${encodeURIComponent(q)}`, ownerA).expect(200);
      expect(names(res.body)).toEqual(['Johanna Huber']);
    }
  });

  it('filters by booking date range', async () => {
    const res = await get('transactions?dateFrom=2026-11-01&dateTo=2026-11-30', ownerA).expect(200);
    expect(names(res.body)).toEqual(['Johanna Huber', 'Muster GmbH']);
    await get('transactions?dateFrom=11.2026', ownerA).expect(400);
  });

  it('summary counts and open sum follow the same filters as the list', async () => {
    const all = await get('transactions/summary', ownerA).expect(200);
    expect(all.body).toEqual({
      unmatchedCount: 3,
      unmatchedOpenAmount: '3577.30',
      matchedCount: 0,
      ignoredCount: 0,
    });
    const filtered = await get('transactions/summary?q=huber', ownerA).expect(200);
    expect(filtered.body).toMatchObject({
      unmatchedCount: 2,
      unmatchedOpenAmount: '2326.80',
    });
    const empty = await get('transactions/summary?q=nobody', ownerA).expect(200);
    expect(empty.body).toMatchObject({ unmatchedCount: 0, unmatchedOpenAmount: '0.00' });
  });

  it('is tenant scoped and admin only', async () => {
    await get('transactions/summary', salesA).expect(403);
    await get('transactions?q=huber', salesA).expect(403);
    // tenant B has the module disabled and, regardless, sees none of tenant A
    await get('transactions/summary', ownerB).expect(404);
  });
});
