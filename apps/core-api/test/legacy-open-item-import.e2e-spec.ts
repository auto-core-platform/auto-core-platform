import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import { createTestAuthToken } from './tenant-test-utils.js';

const SOURCE = 'synthetic-import';
const HEADERS = [
  'external_id',
  'document_external_id',
  'customer_external_id',
  'legal_entity_code',
  'site_code',
  'doc_type',
  'doc_no',
  'doc_date',
  'due_date',
  'currency',
  'original_amount',
  'remaining_amount',
  'balance_as_of',
  'instalments',
  'legal_hold',
];
const LEGAL_ENTITY = 'Synthetic Seller';
const CUSTOMER_HEADERS = ['external_id', 'type', 'company_name'];

/** ISO day relative to today, so the overdue split never depends on the calendar. */
function day(offset: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

/** Raw upload bytes: serializeCsv would prefix negative amounts with an apostrophe. */
function csv(rows: Record<string, string>[]): Buffer {
  const lines = rows.map((row) =>
    HEADERS.map((header) => row[header]).join(';'),
  );
  return Buffer.from([HEADERS.join(';'), ...lines].join('\n'), 'utf8');
}

function item(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    external_id: 'OI001',
    document_external_id: '',
    customer_external_id: 'C001',
    legal_entity_code: LEGAL_ENTITY,
    site_code: '',
    doc_type: 'INVOICE',
    doc_no: 'OLD-001',
    doc_date: day(-60),
    due_date: day(-30),
    currency: 'EUR',
    original_amount: '120.00',
    remaining_amount: '70.00',
    balance_as_of: day(-1),
    instalments: '[]',
    legal_hold: 'false',
    ...overrides,
  };
}

const SNAPSHOT = () => [
  item(),
  item({
    external_id: 'OI002',
    doc_type: 'CREDIT_MEMO',
    doc_no: 'OLD-C01',
    due_date: '',
    original_amount: '-12.00',
    remaining_amount: '-12.00',
  }),
  item({
    external_id: 'OI003',
    customer_external_id: 'C002',
    doc_no: 'OLD-002',
    due_date: day(30),
    original_amount: '30.00',
    remaining_amount: '30.00',
  }),
];

describe('Legacy open item import (e2e)', () => {
  const suite = setupImportE2eSuite('aut630-open');
  const open = createImportTestClient(suite, {
    entityType: 'LEGACY_OPEN_ITEM',
    sourceSystem: SOURCE,
    headers: HEADERS,
    auditEntityTypes: ['LegacyDocument'],
  });
  const customers = createImportTestClient(suite, {
    entityType: 'CUSTOMER',
    sourceSystem: SOURCE,
    headers: CUSTOMER_HEADERS,
    auditEntityTypes: ['Customer'],
  });
  let customerIds: Record<string, string>;

  const get = (path: string, bearer = suite.token) =>
    request(suite.app.getHttpServer())
      .get(`/api/finance/legacy-open-items${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  beforeEach(async () => {
    await suite.prisma.importSource.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        key: SOURCE,
        label: 'Synthetic Import',
      },
    });
    await suite.prisma.legalEntity.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        name: LEGAL_ENTITY,
        country_iso: 'AT',
      },
    });
    const job = await customers.dryRun([
      { external_id: 'C001', type: 'COMPANY', company_name: 'Alpha GmbH' },
      { external_id: 'C002', type: 'COMPANY', company_name: 'Beta GmbH' },
    ]);
    await customers.applyJob(job.id);
    customerIds = Object.fromEntries(
      (await customers.mappings()).map((row) => [
        row.external_id,
        row.entity_id,
      ]),
    );
  });

  async function importSnapshot(rows: Record<string, string>[]) {
    const job = await open.dryRun(csv(rows));
    return open.applyJob(job.id);
  }

  async function countFinancialRows() {
    const { prisma } = suite;
    return Promise.all([
      prisma.invoice.count(),
      prisma.payment.count(),
      prisma.accountingExport.count(),
    ]);
  }

  it('imports a snapshot read-only: totals match the control sum and no invoice or payment is created', async () => {
    const before = await countFinancialRows();
    const job = await open.dryRun(csv(SNAPSHOT()));
    expect(job.totals).toMatchObject({ rows: 3, create: 3, error: 0 });
    expect(
      await suite.prisma.legacyDocument.count({
        where: { tenant_id: suite.tenant.tenantId },
      }),
    ).toBe(0);
    await open.applyJob(job.id);

    const docs = await suite.prisma.legacyDocument.findMany({
      where: { tenant_id: suite.tenant.tenantId, doc_type: 'OPEN_ITEM' },
    });
    expect(docs).toHaveLength(3);
    expect(docs.every((doc) => doc.migration_run_id !== null)).toBe(true);
    expect(await countFinancialRows()).toEqual(before);

    const list = (await get('').expect(200)).body;
    expect(list.as_of).toBe(day(-1));
    expect(list.totals.remaining_amount).toBe('88.00');
    expect(
      Object.fromEntries(
        list.totals.by_customer.map(
          (entry: { customer_name: string; remaining_amount: string }) => [
            entry.customer_name,
            entry.remaining_amount,
          ],
        ),
      ),
    ).toEqual({ 'Alpha GmbH': '58.00', 'Beta GmbH': '30.00' });
  });

  it('filters by overdue and customer, exports CSV and summarises a customer', async () => {
    await importSnapshot(SNAPSHOT());

    const overdue = (await get('?overdue=true').expect(200)).body;
    expect(
      overdue.items.map((entry: { doc_no: string }) => entry.doc_no),
    ).toEqual(['OLD-001']);
    const byCustomer = (
      await get(`?customerId=${customerIds.C002}`).expect(200)
    ).body;
    expect(byCustomer.items).toHaveLength(1);
    expect(byCustomer.totals.remaining_amount).toBe('30.00');

    const csv = await get('/export')
      .expect(200)
      .expect('Content-Type', /text\/csv/);
    const lines = csv.text.trim().split('\n');
    expect(lines).toHaveLength(4);
    expect(csv.text).toContain('-12.00');

    const summary = (
      await get(`/customers/${customerIds.C001}/summary`).expect(200)
    ).body;
    expect(summary).toMatchObject({
      count: 2,
      overdue_count: 1,
      net_open_amount: '58.00',
      currency: 'EUR',
    });
  });

  it('replaces the snapshot on a new run and keeps the older one marked superseded', async () => {
    await importSnapshot(SNAPSHOT());
    await importSnapshot([
      item({
        external_id: 'OI100',
        doc_no: 'NEW-001',
        remaining_amount: '20.00',
      }),
    ]);

    const list = (await get('').expect(200)).body;
    expect(list.items.map((entry: { doc_no: string }) => entry.doc_no)).toEqual(
      ['NEW-001'],
    );
    expect(list.totals.remaining_amount).toBe('20.00');

    const docs = await suite.prisma.legacyDocument.findMany({
      where: { tenant_id: suite.tenant.tenantId, doc_type: 'OPEN_ITEM' },
    });
    expect(docs).toHaveLength(4);
    expect(
      docs.filter((doc) => doc.superseded_by_run_id !== null),
    ).toHaveLength(3);
    const runs = await suite.prisma.migrationRun.findMany({
      where: { tenant_id: suite.tenant.tenantId },
    });
    expect(runs.map((run) => run.status)).toEqual(['APPLIED', 'APPLIED']);
  });

  it('blocks a snapshot with an unknown customer and keeps the current one', async () => {
    await importSnapshot(SNAPSHOT());
    const job = await open.dryRun(
      csv([
        item({ external_id: 'OI200', doc_no: 'NEW-002' }),
        item({
          external_id: 'OI201',
          customer_external_id: 'C999',
          doc_no: 'NEW-003',
        }),
      ]),
    );
    expect(job.totals).toMatchObject({ create: 1, error: 1 });
    expect((await open.rowsOf(job.id))[1].errors).toEqual([
      expect.objectContaining({ code: 'IMPORT_UNKNOWN_CUSTOMER' }),
    ]);
    await open.applyJob(job.id);

    const list = (await get('').expect(200)).body;
    expect(list.items).toHaveLength(3);
    expect(list.totals.remaining_amount).toBe('88.00');
  });

  it('is limited to admins and accountants and isolated per tenant', async () => {
    await importSnapshot(SNAPSHOT());
    const salesUid = `e2e-sales-${suite.tenant.tenantId}`;
    const salesEmail = `${salesUid}@example.com`;
    await suite.basePrisma.user.create({
      data: {
        firebaseUid: salesUid,
        email: salesEmail,
        active_tenant_id: suite.tenant.tenantId,
        memberships: {
          create: {
            tenant_id: suite.tenant.tenantId,
            role: 'SALES',
            is_active: true,
          },
        },
      },
    });
    const sales = createTestAuthToken(suite.app.get(AuthService), {
      tenantId: suite.tenant.tenantId,
      firebaseUid: salesUid,
      email: salesEmail,
      role: 'SALES',
    });
    await get('', sales).expect(403);
    await get('/export', sales).expect(403);
    await get(`/customers/${customerIds.C001}/summary`, sales).expect(403);

    const other = (await get('', suite.otherToken).expect(200)).body;
    expect(other.items).toEqual([]);
    expect(other.totals.remaining_amount).toBe('0.00');
  });
});
