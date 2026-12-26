import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CustomerType, Prisma } from '@prisma/client';
import { join } from 'node:path';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import {
  DASHBOARD_ENTITY_UPDATED_EVENT,
  type DashboardEntityUpdatedPayload,
} from '../src/dashboard-realtime/dashboard-events.types.js';
import { publishOpenItemSnapshot } from '../src/import/legacy-open-item-import.apply.js';
import {
  parseMigrationManifestJson,
  validateMigrationBundle,
} from '../src/import/migration-manifest.validator.js';
import {
  addDays,
  daysOverdue,
  viennaToday,
} from '../src/finance/receivables/receivables-bucket.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import { createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
} from './tenant-test-utils.js';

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

/** JSON cells (instalments) carry quotes and need CSV quoting. */
function quoteCell(value: string): string {
  return value.includes('"') ? `"${value.replaceAll('"', '""')}"` : value;
}

/** Raw upload bytes: serializeCsv would prefix negative amounts with an apostrophe. */
function csv(rows: Record<string, string>[]): Buffer {
  const lines = rows.map((row) =>
    HEADERS.map((header) => quoteCell(row[header])).join(';'),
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

/** A dashboard socket that collects the snapshot events it gets. */
async function listen(baseUrl: string, token: string) {
  const socket: Socket = io(`${baseUrl}/dashboard-realtime`, {
    path: '/api/socket.io',
    transports: ['websocket'],
    reconnection: false,
    auth: { token: token.replace(/^Bearer /, '') },
  });
  const events: DashboardEntityUpdatedPayload[] = [];
  socket.on(
    DASHBOARD_ENTITY_UPDATED_EVENT,
    (payload: DashboardEntityUpdatedPayload) => {
      if (payload.type === 'LEGACY_OPEN_ITEM_SNAPSHOT') events.push(payload);
    },
  );
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return { socket, events };
}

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
    return open.applyJob(job.id, undefined, {
      accept_snapshot_replacement: true,
    });
  }

  /** Dry-runs a good row plus a blocked one, checks the block reason, then checks that apply is refused and the job stays unlocked. */
  async function applyWithBlockedSecondRow(
    good: Record<string, string>,
    blocked: Record<string, string>,
    code: string,
  ) {
    const job = await open.dryRun(csv([item(good), item(blocked)]));
    expect(job.totals).toMatchObject({ create: 1, error: 1 });
    expect((await open.rowsOf(job.id))[1].errors).toEqual([
      expect.objectContaining({ code }),
    ]);
    const refused = await request(suite.app.getHttpServer())
      .post(`/api/imports/${job.id}/apply`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(400);
    expect(refused.body).toMatchObject({
      code: 'IMPORT_OPEN_ITEM_SNAPSHOT_HAS_ERRORS',
    });
    const stored = await suite.prisma.importJob.findFirst({
      where: { id: job.id, tenant_id: suite.tenant.tenantId },
      select: { status: true, migration_run_id: true },
    });
    expect(stored).toEqual({ status: 'DRY_RUN_DONE', migration_run_id: null });
  }

  async function countFinancialRows() {
    const { prisma } = suite;
    return Promise.all([
      prisma.invoice.count(),
      prisma.payment.count(),
      prisma.accountingExport.count(),
    ]);
  }

  it('imports the filled wizard template with German values, without invoice or payment (AUT-2967)', async () => {
    const before = await countFinancialRows();
    const template = await request(suite.app.getHttpServer())
      .get('/api/imports/templates/LEGACY_OPEN_ITEM')
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(200);
    const fields = template.body.fields as { key: string; label_de: string }[];
    const header = fields.map((field) => field.label_de).join(';');
    const german = createImportTestClient(suite, {
      entityType: 'LEGACY_OPEN_ITEM',
      sourceSystem: SOURCE,
      headers: fields.map((field) => field.label_de),
      auditEntityTypes: ['LegacyDocument'],
      mapping: Object.fromEntries(
        fields.map((field) => [field.key, field.label_de]),
      ),
    });
    const toGerman = (iso: string) => iso.split('-').reverse().join('.');
    const stamp = toGerman(day(-1));
    const docDate = toGerman(day(-60));
    const line = (no: string, type: string, amount: string) =>
      `${no};;C001;${LEGAL_ENTITY};;${type};${no};${docDate};;EUR;${amount};${amount};${stamp};;`;

    const blocked = await german.dryRun(
      Buffer.from([header, line('OP-9', 'Rechnung', '1.234')].join('\n')),
    );
    expect(blocked.totals).toMatchObject({ create: 0, error: 1 });

    const job = await german.dryRun(
      Buffer.from(
        [
          header,
          line('OP-1', 'Rechnung', '1.234,56'),
          line('OP-2', 'Gutschrift', '-12,00'),
        ].join('\n'),
      ),
    );
    expect(job.totals).toMatchObject({ create: 2, error: 0 });
    await german.applyJob(job.id);

    const list = await get('').expect(200);
    expect(list.body.totals.remaining_amount).toBe('1222.56');
    expect(list.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          doc_type: 'INVOICE',
          doc_date: day(-60),
          remaining_amount: '1234.56',
        }),
      ]),
    );
    expect(await countFinancialRows()).toEqual(before);
  });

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
    expect(list.total).toBe(3);
    const byCustomer = (await get('/customers').expect(200)).body;
    expect(byCustomer.total).toBe(2);
    expect(byCustomer.totals.remaining_amount).toBe(
      list.totals.remaining_amount,
    );
    expect(
      byCustomer.items.map(
        (entry: { customer_name: string; remaining_amount: string }) => [
          entry.customer_name,
          entry.remaining_amount,
        ],
      ),
    ).toEqual([
      ['Alpha GmbH', '58.00'],
      ['Beta GmbH', '30.00'],
    ]);
  });

  it('warns about an invoice without due date and offers it under its own count and filter (AUT-2990)', async () => {
    const job = await open.dryRun(
      csv([...SNAPSHOT(), item({ external_id: 'OI004', due_date: '' })]),
    );
    expect(job.totals).toMatchObject({ create: 4, error: 0 });
    const warnings = (await open.rowsOf(job.id)).map((row) => row.warnings);
    expect(warnings.map((list) => list.length)).toEqual([0, 0, 0, 1]);
    expect(warnings[3]).toEqual([
      expect.objectContaining({ code: 'IMPORT_OPEN_ITEM_NO_DUE_DATE' }),
    ]);
    await open.applyJob(job.id);

    // The credit memo has no due date either and does not count.
    const overdue = (await get('?overdue=true').expect(200)).body;
    expect(overdue.total).toBe(1);
    expect(overdue.no_due_date_count).toBe(1);
    const missing = (await get('?noDueDate=true').expect(200)).body;
    expect(missing.total).toBe(1);
    expect(missing.items[0]).toMatchObject({
      doc_no: 'OLD-001',
      due_date: null,
      remaining_amount: '70.00',
    });
    const byCustomer = (await get('/customers?noDueDate=true').expect(200))
      .body;
    expect(byCustomer.total).toBe(1);
    expect(byCustomer.no_due_date_count).toBe(1);
    const exported = (await get('/export?noDueDate=true').expect(200)).text;
    expect(exported.trim().split('\n')).toHaveLength(2);
  });

  it('applies the column limits +-99999999.99 that the dry run reports as new', async () => {
    const limit = (external_id: string, amount: string) =>
      item({
        external_id,
        doc_type: amount.startsWith('-') ? 'CREDIT_MEMO' : 'INVOICE',
        original_amount: amount,
        remaining_amount: amount,
      });
    const job = await open.dryRun(
      csv([limit('OI-MAX', '99999999.99'), limit('OI-MIN', '-99999999.99')]),
    );
    expect(job.totals).toMatchObject({ create: 2, error: 0 });
    await open.applyJob(job.id);
    const docs = await suite.prisma.legacyDocument.findMany({
      where: { tenant_id: suite.tenant.tenantId, doc_type: 'OPEN_ITEM' },
      orderBy: { external_id: 'asc' },
    });
    expect(docs.map((doc) => doc.remaining_amount?.toFixed(2))).toEqual([
      '99999999.99',
      '-99999999.99',
    ]);
  });

  it('reports an amount above the column limit as an error row and refuses apply', async () => {
    await applyWithBlockedSecondRow(
      {},
      {
        external_id: 'OI-BIG',
        original_amount: '999999999999.00',
      },
      'IMPORT_AMOUNT_OUT_OF_RANGE',
    );
  });

  it('sums open and overdue amounts over all pages, without future instalments, like the database (AUT-2973)', async () => {
    const tenantId = suite.tenant.tenantId;
    await importSnapshot([
      item({
        doc_no: 'DUE-001',
        original_amount: '450.00',
        remaining_amount: '450.00',
      }),
      item({
        external_id: 'OI002',
        doc_no: 'RATE-001',
        due_date: day(3),
        original_amount: '600.00',
        remaining_amount: '600.00',
        instalments: JSON.stringify([
          { due_date: day(-10), remaining_amount: '300.00' },
          { due_date: day(3), remaining_amount: '300.00' },
        ]),
      }),
      item({
        external_id: 'OI003',
        customer_external_id: 'C002',
        doc_no: 'NEW-001',
        due_date: day(30),
        original_amount: '30.00',
        remaining_amount: '30.00',
      }),
    ]);

    const customerId = customerIds.C001;
    for (const query of [
      `?customerId=${customerId}&overdue=true`,
      `?customerId=${customerId}`,
      `?customerId=${customerId}&pageSize=1&page=2`,
    ]) {
      expect((await get(query).expect(200)).body.totals).toMatchObject({
        remaining_amount: '1050.00',
        overdue_amount: '750.00',
      });
    }
    const { totals, aging } = (await get('').expect(200)).body;
    expect(totals).toMatchObject({
      remaining_amount: '1080.00',
      overdue_amount: '750.00',
    });
    // The age groups split the same figure (AUT-2983).
    expect(
      aging.buckets.reduce(
        (sum: number, group: { overdue_amount: string }) =>
          sum + Number(group.overdue_amount),
        0,
      ),
    ).toBe(750);
    expect(
      (await get(`?customerId=${customerIds.C002}`).expect(200)).body.totals,
    ).toMatchObject({ remaining_amount: '30.00', overdue_amount: '0.00' });

    const view = (await get('/customers').expect(200)).body;
    expect(view.totals).toEqual({
      remaining_amount: '1080.00',
      overdue_amount: '750.00',
    });
    expect(
      view.items.map((c: { overdue_amount: string }) => c.overdue_amount),
    ).toEqual(['750.00', '0.00']);

    const docs = await suite.prisma.legacyDocument.findMany({
      where: {
        tenant_id: tenantId,
        doc_type: 'OPEN_ITEM',
        superseded_by_run_id: null,
      },
    });
    expect(
      docs
        .reduce((total, doc) => total + Number(doc.remaining_amount), 0)
        .toFixed(2),
    ).toBe('1080.00');
    const past = docs.flatMap((doc) => {
      const { instalments } = doc.payload_json as {
        instalments: { due_date: string; remaining_amount: string }[];
      };
      return instalments.length
        ? instalments
        : [
            {
              due_date: doc.due_date!.toISOString().slice(0, 10),
              remaining_amount: String(doc.remaining_amount),
            },
          ];
    });
    expect(
      past
        .filter((entry) => entry.due_date < day(0))
        .reduce((total, entry) => total + Number(entry.remaining_amount), 0)
        .toFixed(2),
    ).toBe('750.00');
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
      .set('Accept-Language', 'de')
      .expect(200)
      .expect('Content-Type', /text\/csv/);
    const lines = csv.text.trim().split('\n');
    expect(lines).toHaveLength(4);
    expect(csv.text.startsWith('\uFEFFKunde;Art;Beleg;')).toBe(true);
    expect(csv.text).toContain('Rechnung;');
    expect(csv.text).toContain(';-12,00;');
    const english = await get('/export')
      .set('Accept-Language', 'en')
      .expect(200);
    expect(english.text).toContain('Customer;Type;Document;');
    expect(english.text).toContain(';-12.00;');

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

  it('hides settled items (remaining 0.00) by default; includeSettled shows them in list, total and CSV, customer summary stays whole', async () => {
    await importSnapshot([
      ...SNAPSHOT(),
      item({
        external_id: 'OI009',
        doc_no: 'OLD-SETTLED',
        original_amount: '40.00',
        remaining_amount: '0.00',
      }),
    ]);

    const hidden = (await get('').expect(200)).body;
    expect(hidden.total).toBe(3);
    expect(hidden.totals.remaining_amount).toBe('88.00');
    expect(
      hidden.items.map((entry: { doc_no: string }) => entry.doc_no),
    ).not.toContain('OLD-SETTLED');

    const shown = (await get('?includeSettled=true').expect(200)).body;
    expect(shown.total).toBe(4);
    expect(shown.totals.remaining_amount).toBe('88.00');
    expect(
      shown.items.map((entry: { doc_no: string }) => entry.doc_no),
    ).toContain('OLD-SETTLED');

    const csvHidden = (await get('/export').expect(200)).text;
    expect(csvHidden).not.toContain('OLD-SETTLED');
    const csvShown = (await get('/export?includeSettled=true').expect(200))
      .text;
    expect(csvShown).toContain('OLD-SETTLED');

    const summary = (
      await get(`/customers/${customerIds.C001}/summary`).expect(200)
    ).body;
    expect(summary.count).toBe(3);
    expect(summary.net_open_amount).toBe('58.00');
  });

  it('finds a customer despite umlaut spelling or typo and items by amount, in list and CSV; doc numbers stay exact', async () => {
    const extra = await customers.dryRun([
      { external_id: 'C003', type: 'COMPANY', company_name: 'Taxi Pölzl KG' },
      // Sounds like the letters of an "AR…" document number.
      { external_id: 'C004', type: 'COMPANY', company_name: 'Auer GmbH' },
    ]);
    await customers.applyJob(extra.id);
    await importSnapshot([
      ...SNAPSHOT(),
      item({
        external_id: 'OI005',
        customer_external_id: 'C003',
        doc_no: 'TP-100',
        original_amount: '100.00',
        remaining_amount: '100.00',
      }),
      item({
        external_id: 'OI006',
        customer_external_id: 'C003',
        doc_no: 'TP-200',
        original_amount: '100.00',
        remaining_amount: '40.00',
      }),
      item({
        external_id: 'OI007',
        customer_external_id: 'C004',
        doc_no: 'AU-100',
      }),
    ]);
    const found = async (search: string) =>
      (
        await get(`?search=${encodeURIComponent(search)}`).expect(200)
      ).body.items
        .map((entry: { doc_no: string }) => entry.doc_no)
        .sort();

    for (const search of ['Pölzl', 'Poelzl', 'Pölzll', '100', '100,00']) {
      expect([search, await found(search)]).toEqual([
        search,
        ['TP-100', 'TP-200'],
      ]);
      const exported = await get(
        `/export?search=${encodeURIComponent(search)}`,
      ).expect(200);
      expect(exported.text.trim().split('\n')).toHaveLength(3);
    }
    expect(await found('40')).toEqual(['TP-200']);
    const typo = await get(`?search=${encodeURIComponent('Pölzll')}`);
    expect(typo.body.totals.overdue_amount).toBe('140.00');
    const foreign = await get('?search=Poelzl', suite.otherToken).expect(200);
    expect(foreign.body.items).toEqual([]);
    for (const search of [
      'TP-101',
      'OLD-003',
      'AR2024-00123',
      'AR202400123',
      'AR/2024/00123',
      '%',
      '_',
      'Xylophon',
    ]) {
      expect([search, await found(search)]).toEqual([search, []]);
    }
  });

  it('never treats a past-due credit as overdue in list, totals, CSV and summary', async () => {
    await importSnapshot([
      item(),
      item({
        external_id: 'OI004',
        doc_type: 'CREDIT_MEMO',
        doc_no: 'OLD-C02',
        due_date: day(-10),
        original_amount: '-120.00',
        remaining_amount: '-120.00',
      }),
    ]);

    const overdue = (await get('?overdue=true').expect(200)).body;
    expect(
      overdue.items.map((entry: { doc_no: string }) => entry.doc_no),
    ).toEqual(['OLD-001']);
    expect(overdue.totals.remaining_amount).toBe('70.00');

    const all = (await get('').expect(200)).body;
    const credit = all.items.find(
      (entry: { doc_no: string }) => entry.doc_no === 'OLD-C02',
    );
    expect(credit).toMatchObject({
      remaining_amount: '-120.00',
      overdue: false,
    });

    const exported = await get('/export')
      .set('Accept-Language', 'de')
      .expect(200);
    const creditLine = exported.text
      .split('\r\n')
      .find((line: string) => line.includes('OLD-C02'));
    expect(creditLine).toContain('Gutschrift;');
    expect(creditLine).toMatch(/;Nein;0;[^;]*;0;0,00$/);

    const summary = (
      await get(`/customers/${customerIds.C001}/summary`).expect(200)
    ).body;
    expect(summary.overdue_count).toBe(1);
  });

  it('counts an item with a past instalment as overdue in list, filter, totals, CSV and summary', async () => {
    const instalments = JSON.stringify([
      { due_date: day(-20), remaining_amount: '300.00' },
      { due_date: day(10), remaining_amount: '300.00' },
    ]);
    await importSnapshot([
      item({
        external_id: 'OI202',
        doc_no: 'RE-A-2003',
        original_amount: '600.00',
        remaining_amount: '600.00',
        due_date: day(10),
        instalments: JSON.stringify([
          { due_date: day(-20), remaining_amount: '0.00' },
          { due_date: day(10), remaining_amount: '600.00' },
        ]),
      }),
    ]);
    expect((await get('?overdue=true').expect(200)).body.total).toBe(0);
    expect(
      (await get(`/customers/${customerIds.C001}/summary`).expect(200)).body
        .overdue_count,
    ).toBe(0);

    await importSnapshot([
      item({
        external_id: 'OI200',
        doc_no: 'RE-A-2001',
        original_amount: '900.00',
        remaining_amount: '600.00',
        due_date: day(10),
        instalments,
      }),
      item({
        external_id: 'OI201',
        customer_external_id: 'C002',
        doc_no: 'RE-A-2002',
        original_amount: '500.00',
        remaining_amount: '500.00',
        due_date: day(-40),
        instalments: JSON.stringify([
          { due_date: day(5), remaining_amount: '500.00' },
        ]),
      }),
    ]);
    const overdue = (await get('?overdue=true').expect(200)).body;
    expect(overdue.total).toBe(1);
    expect(overdue.totals.remaining_amount).toBe('600.00');
    expect(overdue.items[0]).toMatchObject({
      doc_no: 'RE-A-2001',
      overdue: true,
      due_date: day(-20),
      next_due_date: day(10),
      overdue_instalment_count: 1,
      overdue_amount: '300.00',
    });
    const customerView = (await get('/customers').expect(200)).body;
    expect(
      customerView.items.map(
        (c: { customer_name: string; overdue_amount: string }) => [
          c.customer_name,
          c.overdue_amount,
        ],
      ),
    ).toEqual([
      ['Alpha GmbH', '300.00'],
      ['Beta GmbH', '0.00'],
    ]);
    expect(overdue.items[0].instalments).toEqual([
      { due_date: day(-20), remaining_amount: '300.00', overdue: true },
      { due_date: day(10), remaining_amount: '300.00', overdue: false },
    ]);

    const all = (await get('').expect(200)).body;
    const ahead = all.items.find(
      (entry: { doc_no: string }) => entry.doc_no === 'RE-A-2002',
    );
    expect(ahead.overdue).toBe(false);

    const exported = await get('/export')
      .set('Accept-Language', 'en')
      .expect(200);
    const line = exported.text
      .split('\r\n')
      .find((entry: string) => entry.includes('RE-A-2001'));
    const age = daysOverdue(day(-20), viennaToday());
    expect(line?.endsWith(`;Yes;${age};${day(10)};1;300.00`)).toBe(true);

    const summary = (
      await get(`/customers/${customerIds.C001}/summary`).expect(200)
    ).body;
    expect(summary.overdue_count).toBe(1);
    const other = (
      await get(`/customers/${customerIds.C002}/summary`).expect(200)
    ).body;
    expect(other.overdue_count).toBe(0);
  });

  it('sums the CSV overdue amount over items with and without instalments', async () => {
    await importSnapshot([
      ...SNAPSHOT(),
      item({
        external_id: 'OI300',
        doc_no: 'RE-A-3001',
        original_amount: '600.00',
        remaining_amount: '600.00',
        due_date: day(10),
        instalments: JSON.stringify([
          { due_date: day(-20), remaining_amount: '300.00' },
          { due_date: day(10), remaining_amount: '300.00' },
        ]),
      }),
    ]);

    const amounts = Object.fromEntries(
      (await get('').expect(200)).body.items.map(
        (entry: { doc_no: string; overdue_amount: string }) => [
          entry.doc_no,
          entry.overdue_amount,
        ],
      ),
    );
    expect(amounts).toEqual({
      'OLD-001': '70.00',
      'OLD-C01': '0.00',
      'OLD-002': '0.00',
      'RE-A-3001': '300.00',
    });

    const exported = await get('/export')
      .set('Accept-Language', 'en')
      .expect(200);
    const sum = exported.text
      .trimEnd()
      .split('\r\n')
      .slice(1)
      .reduce((total, row) => total + Number(row.split(';').at(-1)), 0);
    expect(sum).toBe(370);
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

  it('leaves exactly one complete snapshot when two imports of the same legal entity are applied at once', async () => {
    const big = await open.dryRun(csv(SNAPSHOT()));
    const small = await open.dryRun(
      csv([
        item({
          external_id: 'OI100',
          doc_no: 'NEW-001',
          remaining_amount: '20.00',
        }),
      ]),
    );
    // Whichever publishes first, the other one may then be a large drop against it.
    const apply = (id: string) =>
      open.applyJob(id, undefined, { accept_snapshot_replacement: true });
    await Promise.all([apply(big.id), apply(small.id)]);

    const runs = await suite.prisma.migrationRun.findMany({
      where: { tenant_id: suite.tenant.tenantId },
    });
    expect(runs.map((run) => run.status)).toEqual(['APPLIED', 'APPLIED']);
    const docs = await suite.prisma.legacyDocument.findMany({
      where: { tenant_id: suite.tenant.tenantId, doc_type: 'OPEN_ITEM' },
    });
    const visible = docs.filter((doc) => doc.superseded_by_run_id === null);
    expect(new Set(visible.map((doc) => doc.migration_run_id)).size).toBe(1);
    const winner = runs.find((run) => run.id === visible[0].migration_run_id);
    const list = (await get('').expect(200)).body;
    expect(list.items).toHaveLength(
      docs.filter((doc) => doc.migration_run_id === winner?.id).length,
    );
    expect(list.totals.remaining_amount).toBe(
      (winner?.manifest_json as { control_sum: string }).control_sum,
    );
  });

  it('keeps the later publisher complete when run A starts, run B publishes and run A publishes', async () => {
    const { prisma } = suite;
    const tenantId = suite.tenant.tenantId;
    const entity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId, name: LEGAL_ENTITY },
    });
    // Run A has started: its rows are stored but it is not published yet.
    const runA = await prisma.migrationRun.create({
      data: {
        tenant_id: tenantId,
        source_system: SOURCE,
        legal_entity_id: entity.id,
        name: 'Open items A',
        cutover_date: new Date(),
        status: 'DRY_RUN_DONE',
        manifest_json: { kind: 'open_items_snapshot' },
        manifest_sha256: 'a'.repeat(64),
      },
    });
    const jobA = await open.dryRun(csv(SNAPSHOT()));
    const remaining = ['70.00', '30.00', '10.00'];
    await prisma.legacyDocument.createMany({
      data: remaining.map((amount, index) => ({
        tenant_id: tenantId,
        legal_entity_id: entity.id,
        source_system: SOURCE,
        external_id: `A-${index}`,
        doc_type: 'OPEN_ITEM' as const,
        origin: 'PRIOR_SYSTEM' as const,
        doc_no: `A-${index}`,
        doc_date: new Date(`${day(-60)}T00:00:00.000Z`),
        customer_id: customerIds.C001,
        currency: 'EUR',
        net_total: amount,
        vat_total: '0.00',
        gross_total: amount,
        remaining_amount: amount,
        payload_json: {},
        payload_sha256: 'b'.repeat(64),
        retain_until: new Date(
          Date.UTC(new Date().getUTCFullYear() + 8, 11, 31),
        ),
        import_job_id: jobA.id,
        migration_run_id: runA.id,
      })),
    });

    // Run B imports and publishes completely while A is still unpublished.
    await importSnapshot([
      item({
        external_id: 'OI100',
        doc_no: 'B-001',
        remaining_amount: '20.00',
      }),
    ]);
    const whileUnpublished = await prisma.legacyDocument.count({
      where: {
        tenant_id: tenantId,
        migration_run_id: runA.id,
        superseded_by_run_id: null,
      },
    });
    expect(whileUnpublished).toBe(3);

    // A publishes last: it becomes the one current snapshot.
    await prisma.$transaction((tx) =>
      publishOpenItemSnapshot(tx, tenantId, runA.id),
    );

    const list = (await get('').expect(200)).body;
    expect(
      list.items.map((entry: { doc_no: string }) => entry.doc_no).sort(),
    ).toEqual(['A-0', 'A-1', 'A-2']);
    expect(list.totals.remaining_amount).toBe('110.00');
    const finishedA = await prisma.migrationRun.findFirstOrThrow({
      where: { id: runA.id, tenant_id: tenantId },
    });
    expect(
      (finishedA.manifest_json as { control_sum: string }).control_sum,
    ).toBe('110.00');
    expect(
      await prisma.legacyDocument.count({
        where: {
          tenant_id: tenantId,
          migration_run_id: runA.id,
          superseded_by_run_id: { not: null },
        },
      }),
    ).toBe(0);
    expect(
      await prisma.legacyDocument.count({
        where: {
          tenant_id: tenantId,
          doc_no: 'B-001',
          superseded_by_run_id: runA.id,
        },
      }),
    ).toBe(1);
  });

  it('blocks a snapshot with an unknown customer and keeps the current one', async () => {
    await importSnapshot(SNAPSHOT());
    await applyWithBlockedSecondRow(
      { external_id: 'OI200', doc_no: 'NEW-002' },
      { external_id: 'OI201', customer_external_id: 'C999', doc_no: 'NEW-003' },
      'IMPORT_UNKNOWN_CUSTOMER',
    );

    const list = (await get('').expect(200)).body;
    expect(list.items).toHaveLength(3);
    expect(list.totals.remaining_amount).toBe('88.00');
  });

  it('rejects a balance_as_of in the future with its own code and keeps the current snapshot', async () => {
    await importSnapshot(SNAPSHOT());
    const job = await open.dryRun(
      csv([item({ external_id: 'OI300', balance_as_of: day(3) })]),
    );
    expect(job.totals).toMatchObject({ create: 0, error: 1 });
    expect((await open.rowsOf(job.id))[0].errors).toEqual([
      expect.objectContaining({ code: 'IMPORT_SNAPSHOT_DATE_IN_FUTURE' }),
    ]);

    const list = (await get('').expect(200)).body;
    expect(list.items).toHaveLength(3);
  });

  it('compares a one-row file with the current snapshot and replaces it only after confirmation', async () => {
    await importSnapshot(SNAPSHOT());
    const job = await open.dryRun(
      csv([item({ remaining_amount: '100.00', balance_as_of: day(0) })]),
    );
    expect(job.totals.open_items_comparison).toEqual({
      current_count: 3,
      current_sum: '88.00',
      current_as_of: day(-1),
      current_sources: [SOURCE],
      incoming_count: 1,
      incoming_sum: '100.00',
      removed: 2,
      added: 0,
      changed: 1,
      large_drop: true,
      source_changed: false,
    });

    const refused = await request(suite.app.getHttpServer())
      .post(`/api/imports/${job.id}/apply`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(400);
    expect(refused.body.code).toBe(
      'IMPORT_SNAPSHOT_REPLACEMENT_REQUIRES_CONFIRMATION',
    );
    expect((await get('').expect(200)).body.items).toHaveLength(3);

    await open.applyJob(job.id, undefined, {
      accept_snapshot_replacement: true,
    });
    expect((await get('').expect(200)).body.items).toHaveLength(1);
  });

  it('applies an unchanged full file without any confirmation', async () => {
    await importSnapshot(SNAPSHOT());
    const job = await open.dryRun(csv(SNAPSHOT()));
    expect(job.totals.open_items_comparison).toMatchObject({
      removed: 0,
      added: 0,
      changed: 0,
      large_drop: false,
      source_changed: false,
    });
    await open.applyJob(job.id);
  });

  it('warns on a document listed twice and still imports both rows', async () => {
    const job = await open.dryRun(
      csv([
        item({ external_id: 'OI600', doc_no: 'VS-dup' }),
        item({ external_id: 'OI601', doc_no: 'VS-dup' }),
        item({
          external_id: 'OI602',
          doc_no: 'VS-dup',
          remaining_amount: '20.00',
        }),
      ]),
    );
    expect(job.totals).toMatchObject({ create: 3, error: 0 });
    const rows = await open.rowsOf(job.id);
    expect(rows.map((row) => row.warnings)).toEqual([
      [],
      [
        expect.objectContaining({
          code: 'IMPORT_OPEN_ITEM_POSSIBLE_DUPLICATE',
          params: { row: String(rows[0].row_no) },
        }),
      ],
      [],
    ]);

    await open.applyJob(job.id);
    const list = (await get('').expect(200)).body;
    expect(list.items).toHaveLength(3);
    expect(list.totals.remaining_amount).toBe('160.00');
  });

  it('warns on an older file and replaces the newer snapshot only after confirmation', async () => {
    await importSnapshot(SNAPSHOT());
    const job = await open.dryRun(
      csv([
        item({
          external_id: 'OI400',
          doc_no: 'OLD-FILE',
          balance_as_of: day(-10),
          remaining_amount: '10.00',
        }),
      ]),
    );
    expect((await open.rowsOf(job.id))[0].warnings).toEqual([
      expect.objectContaining({ code: 'IMPORT_SNAPSHOT_OLDER_THAN_CURRENT' }),
    ]);

    const apply = (body?: Record<string, unknown>) =>
      request(suite.app.getHttpServer())
        .post(`/api/imports/${job.id}/apply`)
        .set('Authorization', `Bearer ${suite.token}`)
        .send(body);
    const refused = await apply().expect(400);
    expect(refused.body.code).toBe(
      'IMPORT_OLDER_SNAPSHOT_REQUIRES_CONFIRMATION',
    );
    expect((await get('').expect(200)).body.items).toHaveLength(3);

    const unconfirmed = await apply({ accept_older_snapshot: true }).expect(
      400,
    );
    expect(unconfirmed.body.code).toBe(
      'IMPORT_SNAPSHOT_REPLACEMENT_REQUIRES_CONFIRMATION',
    );
    await apply({
      accept_older_snapshot: true,
      accept_snapshot_replacement: true,
    }).expect(202);
    const list = (await get('').expect(200)).body;
    expect(list.items.map((entry: { doc_no: string }) => entry.doc_no)).toEqual(
      ['OLD-FILE'],
    );
  });

  it('asks for the confirmation when a newer file was applied after the older file was dry-run', async () => {
    const olderJob = await open.dryRun(
      csv([item({ external_id: 'OI500', balance_as_of: day(-10) })]),
    );
    await importSnapshot(SNAPSHOT());
    const refused = await request(suite.app.getHttpServer())
      .post(`/api/imports/${olderJob.id}/apply`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(400);
    expect(refused.body.code).toBe(
      'IMPORT_OLDER_SNAPSHOT_REQUIRES_CONFIRMATION',
    );
    expect((await get('').expect(200)).body.items).toHaveLength(3);
  });

  it('compares only with the snapshots of its own tenant', async () => {
    const otherPrisma = createTenantAwarePrisma(
      suite.basePrisma,
      suite.otherTenant.tenantId,
    );
    const otherEntity = await otherPrisma.legalEntity.create({
      data: {
        tenant_id: suite.otherTenant.tenantId,
        name: 'Other Seller',
        country_iso: 'AT',
      },
    });
    const otherRun = await otherPrisma.migrationRun.create({
      data: {
        tenant_id: suite.otherTenant.tenantId,
        source_system: SOURCE,
        legal_entity_id: otherEntity.id,
        name: 'Open items other tenant',
        cutover_date: new Date(`${day(-1)}T00:00:00.000Z`),
        status: 'APPLIED',
        manifest_json: {
          kind: 'open_items_snapshot',
          open_items_as_of: day(-1),
        },
        manifest_sha256: 'x'.repeat(64),
      },
    });
    const retainUntil = new Date(`${day(-60)}T00:00:00.000Z`);
    retainUntil.setUTCFullYear(retainUntil.getUTCFullYear() + 7);
    const otherJob = await otherPrisma.importJob.create({
      data: {
        tenant_id: suite.otherTenant.tenantId,
        entity_type: 'LEGACY_OPEN_ITEM',
        source_system: SOURCE,
        file_name: 'other.csv',
        file_sha256: 'z'.repeat(64),
        mapping_json: {},
        options_json: {},
        totals_json: {},
      },
    });
    const customer = await otherPrisma.customer.create({
      data: {
        tenant_id: suite.otherTenant.tenantId,
        type: 'COMPANY',
        company_name: 'Other GmbH',
        first_name: 'Other',
        last_name: 'Customer',
      },
    });
    await otherPrisma.legacyDocument.create({
      data: {
        tenant_id: suite.otherTenant.tenantId,
        legal_entity_id: otherEntity.id,
        source_system: SOURCE,
        external_id: 'OTHER-1',
        doc_type: 'OPEN_ITEM',
        origin: 'PRIOR_SYSTEM',
        doc_no: 'OTHER-1',
        doc_date: new Date(`${day(-60)}T00:00:00.000Z`),
        customer_id: customer.id,
        currency: 'EUR',
        net_total: '10.00',
        vat_total: '0.00',
        gross_total: '10.00',
        remaining_amount: '10.00',
        payload_json: {},
        payload_sha256: 'y'.repeat(64),
        retain_until: retainUntil,
        migration_run_id: otherRun.id,
        import_job_id: otherJob.id,
      },
    });

    const job = await open.dryRun(
      csv([item({ external_id: 'OI600', balance_as_of: day(-10) })]),
    );
    expect((await open.rowsOf(job.id))[0].warnings).toEqual([]);
    await open.applyJob(job.id);
  });

  it('blocks rows of a second legal entity and keeps the current snapshot on a re-import', async () => {
    await suite.prisma.legalEntity.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        name: 'Synthetic Seller Two',
        country_iso: 'AT',
      },
    });
    await importSnapshot(SNAPSHOT());
    await applyWithBlockedSecondRow(
      { external_id: 'OI300', doc_no: 'NEW-300' },
      {
        external_id: 'OI301',
        doc_no: 'NEW-301',
        legal_entity_code: 'Synthetic Seller Two',
      },
      'IMPORT_LEGAL_ENTITY_MISMATCH',
    );

    const list = (await get('').expect(200)).body;
    expect(list.total).toBe(3);
    expect(list.totals.remaining_amount).toBe('88.00');

    await importSnapshot([
      item({
        external_id: 'OI400',
        doc_no: 'NEW-400',
        legal_entity_code: 'Synthetic Seller Two',
        remaining_amount: '15.00',
      }),
    ]);
    const second = (await get('').expect(200)).body;
    expect(second.total).toBe(4);
    expect(second.totals.remaining_amount).toBe('103.00');

    await importSnapshot([
      item({
        external_id: 'OI500',
        doc_no: 'NEW-500',
        remaining_amount: '5.00',
      }),
    ]);
    const replaced = (await get('').expect(200)).body;
    expect(replaced.total).toBe(2);
    expect(replaced.totals.remaining_amount).toBe('20.00');
  });

  it('keeps balance date, sum and assignment per legal entity in list, filter, CSV and customer summary', async () => {
    const second = await suite.prisma.legalEntity.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        name: 'Synthetic Seller Two',
        country_iso: 'AT',
      },
    });
    await importSnapshot(SNAPSHOT());

    const single = (await get('').expect(200)).body;
    expect(single.as_of).toBe(day(-1));
    expect(single.legal_entities).toHaveLength(1);
    const singleCsv = await get('/export')
      .set('Accept-Language', 'de')
      .expect(200);
    expect(singleCsv.text.startsWith('\uFEFFKunde;Art;Beleg;')).toBe(true);

    await importSnapshot([
      item({
        external_id: 'OI400',
        doc_no: 'NEW-400',
        legal_entity_code: 'Synthetic Seller Two',
        remaining_amount: '15.00',
        balance_as_of: day(-20),
      }),
    ]);

    const list = (await get('').expect(200)).body;
    expect(list.as_of).toBe(day(-20));
    expect(list.legal_entities).toEqual([
      expect.objectContaining({
        name: LEGAL_ENTITY,
        as_of: day(-1),
        count: 3,
        remaining_amount: '88.00',
      }),
      {
        legal_entity_id: second.id,
        name: 'Synthetic Seller Two',
        as_of: day(-20),
        count: 1,
        remaining_amount: '15.00',
        overdue_amount: '15.00',
      },
    ]);
    expect(
      list.items.find(
        (entry: { doc_no: string }) => entry.doc_no === 'NEW-400',
      ),
    ).toMatchObject({
      legal_entity_id: second.id,
      legal_entity_name: 'Synthetic Seller Two',
    });

    const filtered = (await get(`?legalEntityId=${second.id}`).expect(200))
      .body;
    expect(filtered.total).toBe(1);
    expect(filtered.totals.remaining_amount).toBe('15.00');
    expect(filtered.legal_entities).toHaveLength(2);
    await get('?legalEntityId=nope').expect(400);

    const csv = await get(`/export?legalEntityId=${second.id}`)
      .set('Accept-Language', 'de')
      .expect(200);
    const [header, line, ...rest] = csv.text.split('\r\n').filter(Boolean);
    expect(header.startsWith('\uFEFFRechtsträger;Kunde;')).toBe(true);
    expect(line.startsWith('Synthetic Seller Two;Alpha GmbH;')).toBe(true);
    expect(rest).toEqual([]);

    const summary = (
      await get(`/customers/${customerIds.C001}/summary`).expect(200)
    ).body;
    expect(summary).toMatchObject({ as_of: day(-20), mixed_as_of: true });
    const oneEntity = (
      await get(`/customers/${customerIds.C002}/summary`).expect(200)
    ).body;
    expect(oneEntity).toMatchObject({ as_of: day(-1), mixed_as_of: false });

    const other = (
      await get(`?legalEntityId=${second.id}`, suite.otherToken).expect(200)
    ).body;
    expect(other.items).toEqual([]);
    expect(other.legal_entities).toEqual([]);
  });

  it('refuses a file whose only error row sits after the first apply batch and writes nothing', async () => {
    const rows = Array.from({ length: 119 }, (_, index) =>
      item({ external_id: `OIL${index}`, doc_no: `LATE-${index}` }),
    );
    rows.push(
      item({
        external_id: 'OIL999',
        customer_external_id: 'C999',
        doc_no: 'LATE-999',
      }),
    );
    const job = await open.dryRun(csv(rows));
    expect(job.totals).toMatchObject({ create: 119, error: 1 });

    const refused = await request(suite.app.getHttpServer())
      .post(`/api/imports/${job.id}/apply`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(400);
    expect(refused.body).toMatchObject({
      code: 'IMPORT_OPEN_ITEM_SNAPSHOT_HAS_ERRORS',
    });
    expect(
      await suite.prisma.migrationRun.count({
        where: { tenant_id: suite.tenant.tenantId },
      }),
    ).toBe(0);
    expect(
      await suite.prisma.legacyDocument.count({
        where: { tenant_id: suite.tenant.tenantId, doc_type: 'OPEN_ITEM' },
      }),
    ).toBe(0);
  });

  it('marks the published snapshot of each legal entity as current in the import history', async () => {
    await suite.prisma.legalEntity.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        name: 'Synthetic Seller Two',
        country_iso: 'AT',
      },
    });
    const firstOfEntityOne = await importSnapshot(SNAPSHOT());
    const entityTwo = await importSnapshot([
      item({
        external_id: 'OI400',
        doc_no: 'NEW-400',
        legal_entity_code: 'Synthetic Seller Two',
      }),
    ]);
    const secondOfEntityOne = await importSnapshot([
      item({ external_id: 'OI500', doc_no: 'NEW-500' }),
    ]);

    const history = await request(suite.app.getHttpServer())
      .get('/api/imports?limit=100')
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(200);
    const current = (
      history.body.data as { id: string; is_current_snapshot: boolean }[]
    )
      .filter((job) => job.is_current_snapshot)
      .map((job) => job.id)
      .sort();

    expect(current).toEqual([entityTwo.id, secondOfEntityOne.id].sort());
    expect(current).not.toContain(firstOfEntityOne.id);
  });

  it('stores the control sum of the whole snapshot when it spans several apply batches', async () => {
    const rows = Array.from({ length: 120 }, (_, index) =>
      item({
        external_id: `OIB${index}`,
        doc_no: `BATCH-${index}`,
        original_amount: '2.00',
        remaining_amount: '1.50',
      }),
    );
    await importSnapshot(rows);
    const runs = await suite.prisma.migrationRun.findMany({
      where: { tenant_id: suite.tenant.tenantId },
    });
    expect(runs).toHaveLength(1);
    expect(runs[0].manifest_json).toMatchObject({ control_sum: '180.00' });
    const list = (await get('?pageSize=1').expect(200)).body;
    expect(list.total).toBe(120);
    expect(list.totals.remaining_amount).toBe('180.00');
  });

  it('pages the list while totals cover the whole filtered snapshot and customers load on demand', async () => {
    await importSnapshot(SNAPSHOT());
    const first = (await get('?page=1&pageSize=2').expect(200)).body;
    expect(first).toMatchObject({ page: 1, page_size: 2, total: 3 });
    expect(first.items).toHaveLength(2);
    expect(first.totals.remaining_amount).toBe('88.00');
    const second = (await get('?page=2&pageSize=2').expect(200)).body;
    expect(second.items).toHaveLength(1);

    const filtered = (
      await get(`?customerId=${customerIds.C002}&pageSize=1`).expect(200)
    ).body;
    expect(filtered.total).toBe(1);
    expect(filtered.customers).toBeUndefined();
    expect(filtered.totals.by_customer).toBeUndefined();
    await get('?pageSize=500').expect(400);

    const totals = (await get('/customers?pageSize=1&page=2').expect(200)).body;
    expect(totals).toMatchObject({
      page: 2,
      total: 2,
      totals: { remaining_amount: '88.00' },
    });
    expect(
      totals.items.map((c: { customer_name: string }) => c.customer_name),
    ).toEqual(['Beta GmbH']);

    const names = async (query: string) =>
      (await get(`/customer-options${query}`).expect(200)).body.options.map(
        (c: { customer_name: string }) => c.customer_name,
      );
    expect(await names('')).toEqual(['Alpha GmbH', 'Beta GmbH']);
    expect(await names('?search=bet')).toEqual(['Beta GmbH']);
    expect(await names(`?customerId=${customerIds.C001}`)).toEqual([
      'Alpha GmbH',
    ]);
    expect(await names('?search=zzz')).toEqual([]);
    await get('/customer-options?customerId=nope').expect(400);
  });

  it('returns an empty customer view and no options without a snapshot', async () => {
    expect((await get('/customers').expect(200)).body).toMatchObject({
      items: [],
      total: 0,
      totals: { remaining_amount: '0.00' },
    });
    expect((await get('/customer-options').expect(200)).body).toEqual({
      options: [],
      has_more: false,
    });
  });

  it('reconciles the fixture manifest control total and the list equals it', async () => {
    const dir = join(process.cwd(), 'test/fixtures/migration-csv-v1');
    const manifest = parseMigrationManifestJson(
      readFileSync(join(dir, 'manifest-open-items.json')),
    );
    const fixture = readFileSync(join(dir, 'open_items.csv'));
    const declared = manifest.control_totals.open_items as string;
    const upload = (file: Buffer, options: object) =>
      request(suite.app.getHttpServer())
        .post('/api/imports')
        .set('Authorization', `Bearer ${suite.token}`)
        .field('entityType', 'LEGACY_OPEN_ITEM')
        .field('sourceSystem', SOURCE)
        .field(
          'mapping',
          JSON.stringify(Object.fromEntries(HEADERS.map((h) => [h, h]))),
        )
        .field('options', JSON.stringify(options))
        .attach('file', file, 'open_items.csv');

    const job = await customers.dryRun([
      { external_id: 'cust-001', type: 'COMPANY', company_name: 'Fixture One' },
      { external_id: 'cust-002', type: 'COMPANY', company_name: 'Fixture Two' },
    ]);
    await customers.applyJob(job.id);

    const bundle = (open_items: Buffer) => ({
      manifest,
      files: {
        'customers.csv': readFileSync(join(dir, 'customers.csv')),
        'open_items.csv': open_items,
      },
    });
    expect(validateMigrationBundle(bundle(fixture))).toEqual([]);
    const tampered = Buffer.from(
      fixture.toString('utf8').replace('70.00', '71.00'),
    );
    expect(
      validateMigrationBundle(bundle(tampered)).map((issue) => issue.code),
    ).toContain('MIGRATION_CONTROL_TOTAL_MISMATCH');

    const response = await upload(fixture, {}).expect(201);
    expect(response.body.totals).toMatchObject({ create: 3, error: 0 });
    await open.applyJob(response.body.id);

    const list = (await get('').expect(200)).body;
    expect(list.as_of).toBe(manifest.control_totals.open_items_as_of);
    expect(list.totals.remaining_amount).toBe(declared);
    const byCustomer = (await get('/customers').expect(200)).body;
    expect(byCustomer.totals.remaining_amount).toBe(declared);
    expect(
      byCustomer.items.reduce(
        (sum: number, entry: { remaining_amount: string }) =>
          sum + Math.round(Number(entry.remaining_amount) * 100),
        0,
      ) / 100,
    ).toBe(Number(declared));
  });

  it('keeps the list under 50 KB with 2,000 customers and pages their totals on demand', async () => {
    await importSnapshot(SNAPSHOT());
    const tenant_id = suite.tenant.tenantId;
    const template = await suite.prisma.legacyDocument.findFirstOrThrow({
      where: { tenant_id, doc_no: 'OLD-002' },
    });
    const many = Array.from({ length: 2000 }, (_, i) => ({
      id: randomUUID(),
      n: String(i).padStart(4, '0'),
    }));
    await suite.prisma.customer.createMany({
      data: many.map(({ id, n }) => ({
        id,
        tenant_id,
        type: CustomerType.COMPANY,
        company_name: `Bulk ${n} GmbH`,
        first_name: '',
        last_name: '',
      })),
    });
    await suite.prisma.legacyDocument.createMany({
      data: many.map(({ id, n }) => ({
        ...template,
        id: randomUUID(),
        external_id: `BULK-${n}`,
        doc_no: `BULK-${n}`,
        customer_id: id,
        payload_json: template.payload_json as Prisma.InputJsonValue,
      })),
    });

    const response = await get('?pageSize=50').expect(200);
    expect(response.text.length).toBeLessThan(50_000);
    expect(response.body.total).toBe(2003);
    expect(response.body.totals.remaining_amount).toBe('60088.00');

    const customerView = (await get('/customers?pageSize=50').expect(200)).body;
    expect(customerView.total).toBe(2002);
    expect(customerView.items).toHaveLength(50);
    expect(customerView.items[0].customer_name).toBe('Alpha GmbH');
    expect(customerView.totals.remaining_amount).toBe('60088.00');

    const options = (await get('/customer-options').expect(200)).body;
    expect(options.options).toHaveLength(20);
    expect(options.has_more).toBe(true);
    const found = (
      await get('/customer-options?search=bulk%201999').expect(200)
    ).body;
    expect(
      found.options.map((c: { customer_name: string }) => c.customer_name),
    ).toEqual(['Bulk 1999 GmbH']);
  });

  it('searches by document number prefix and customer name, and totals and CSV follow the search', async () => {
    await importSnapshot(SNAPSHOT());
    const docNos = (body: { items: { doc_no: string }[] }) =>
      body.items.map((entry) => entry.doc_no);

    const byDocNo = (await get('?search=old-002').expect(200)).body;
    expect(docNos(byDocNo)).toEqual(['OLD-002']);
    expect(byDocNo.totals.remaining_amount).toBe('30.00');

    const byName = (await get('?search=alph').expect(200)).body;
    expect(docNos(byName)).toEqual(['OLD-001', 'OLD-C01']);
    expect(byName.totals.remaining_amount).toBe('58.00');
    const byNameCustomers = (await get('/customers?search=alph').expect(200))
      .body;
    expect(byNameCustomers.totals.remaining_amount).toBe('58.00');
    expect(byNameCustomers.total).toBe(1);

    const none = (await get('?search=zzz').expect(200)).body;
    expect(none.items).toEqual([]);
    expect(none.totals.remaining_amount).toBe('0.00');

    const csv = await get('/export?search=OLD-002').expect(200);
    expect(csv.text.trim().split('\n')).toHaveLength(2);
    expect(csv.text).toContain('OLD-002');

    await get(`?search=${'x'.repeat(101)}`).expect(400);
  });

  async function tokenForRole(role: 'ADMIN' | 'ACCOUNTING' | 'SALES' | 'TECH') {
    const uid = `e2e-${role.toLowerCase()}-${suite.tenant.tenantId}`;
    const email = `${uid}@example.com`;
    await suite.basePrisma.user.create({
      data: {
        firebaseUid: uid,
        email,
        active_tenant_id: suite.tenant.tenantId,
        memberships: {
          create: {
            tenant_id: suite.tenant.tenantId,
            role,
            is_active: true,
          },
        },
      },
    });
    return createTestAuthToken(suite.app.get(AuthService), {
      tenantId: suite.tenant.tenantId,
      firebaseUid: uid,
      email,
      role,
    });
  }

  describe('restore the previous snapshot', () => {
    const restoreRoute = (jobId: string) =>
      `/api/imports/${jobId}/restore-previous`;
    const preview = (jobId: string, bearer = suite.token) =>
      request(suite.app.getHttpServer())
        .get(restoreRoute(jobId))
        .set('Authorization', `Bearer ${bearer}`);
    const restore = (
      jobId: string,
      previousRunId: string,
      bearer = suite.token,
    ) =>
      request(suite.app.getHttpServer())
        .post(restoreRoute(jobId))
        .set('Authorization', `Bearer ${bearer}`)
        .send({ previousRunId });

    const WRONG = () => [
      item({
        external_id: 'OI900',
        doc_no: 'WRONG-1',
        remaining_amount: '5.00',
      }),
    ];

    async function importRightThenWrong() {
      const right = await importSnapshot(SNAPSHOT());
      const wrong = await importSnapshot(WRONG());
      return { right, wrong };
    }

    const docNos = (body: { items: { doc_no: string }[] }) =>
      body.items.map((entry) => entry.doc_no).sort();

    it('names both states, restores the previous one in list, badge and CSV, keeps every row and audits it', async () => {
      const { right, wrong } = await importRightThenWrong();
      const body = (await preview(wrong.id).expect(200)).body;
      expect(body).toMatchObject({
        legal_entity_name: LEGAL_ENTITY,
        current: { as_of: day(-1), count: 1, remaining_amount: '5.00' },
        previous: { as_of: day(-1), count: 3, remaining_amount: '88.00' },
      });

      await restore(wrong.id, body.previous.run_id).expect(200);

      const list = (await get('').expect(200)).body;
      expect(docNos(list)).toEqual(['OLD-001', 'OLD-002', 'OLD-C01']);
      expect(list.totals.remaining_amount).toBe('88.00');
      const summary = (
        await get(`/customers/${customerIds.C001}/summary`).expect(200)
      ).body;
      expect(summary.net_open_amount).toBe('58.00');
      const exported = (await get('/export').expect(200)).text;
      expect(exported).toContain('OLD-001');
      expect(exported).not.toContain('WRONG-1');
      expect(
        await suite.prisma.legacyDocument.count({
          where: { tenant_id: suite.tenant.tenantId, doc_type: 'OPEN_ITEM' },
        }),
      ).toBe(4);
      const audits = await suite.prisma.auditLog.findMany({
        where: {
          tenant_id: suite.tenant.tenantId,
          entity_type: 'ImportJob',
          entity_id: wrong.id,
        },
      });
      expect(audits.map((entry) => entry.after)).toContainEqual(
        expect.objectContaining({
          event: 'import_job.snapshot_restored',
          restored: expect.objectContaining({ count: 3 }),
          replaced: expect.objectContaining({ count: 1 }),
        }),
      );

      // The restored job is current again; the withdrawn file is not offered as its previous state.
      const restored = (await preview(right.id).expect(200)).body;
      expect(restored.previous).toBeNull();
      await preview(wrong.id).expect(409);
    });

    it('refuses without a previous snapshot, for a replaced job and for a confirmation that is out of date', async () => {
      const first = await importSnapshot(SNAPSHOT());
      const only = (await preview(first.id).expect(200)).body;
      expect(only.previous).toBeNull();
      const none = await restore(first.id, only.current.run_id).expect(409);
      expect(none.body.code).toBe('IMPORT_SNAPSHOT_NO_PREVIOUS');

      const wrong = await importSnapshot(WRONG());
      const replaced = await preview(first.id).expect(409);
      expect(replaced.body.code).toBe('IMPORT_SNAPSHOT_NOT_CURRENT');
      const stale = (await preview(wrong.id).expect(200)).body;
      const mismatch = await restore(wrong.id, stale.current.run_id).expect(
        409,
      );
      expect(mismatch.body.code).toBe('IMPORT_SNAPSHOT_NOT_CURRENT');
      expect(docNos((await get('').expect(200)).body)).toEqual(['WRONG-1']);
    });

    it('is limited to owner and admin and isolated per tenant', async () => {
      const { wrong } = await importRightThenWrong();
      const { previous } = (await preview(wrong.id).expect(200)).body;
      for (const role of ['ACCOUNTING', 'SALES', 'TECH'] as const) {
        const bearer = await tokenForRole(role);
        await preview(wrong.id, bearer).expect(403);
        await restore(wrong.id, previous.run_id, bearer).expect(403);
      }
      await preview(wrong.id, suite.otherToken).expect(404);
      await restore(wrong.id, previous.run_id, suite.otherToken).expect(404);
      expect(docNos((await get('').expect(200)).body)).toEqual(['WRONG-1']);
      const admin = await tokenForRole('ADMIN');
      await restore(wrong.id, previous.run_id, admin).expect(200);
    });
  });

  it('is limited to admins and accountants and isolated per tenant', async () => {
    await importSnapshot(SNAPSHOT());
    const sales = await tokenForRole('SALES');
    await get('', sales).expect(403);
    await get('/export', sales).expect(403);
    await get('/customers', sales).expect(403);
    await get('/customer-options', sales).expect(403);
    await get(`/customers/${customerIds.C001}/summary`, sales).expect(403);

    const other = (await get('', suite.otherToken).expect(200)).body;
    expect(other.items).toEqual([]);
    expect(other.totals.remaining_amount).toBe('0.00');
  });

  describe('closing the legacy stock (AUT-2970)', () => {
    type Candidate = {
      legal_entity_id: string;
      legal_entity_name: string;
      count: number;
      remaining_amount: string;
      as_of: string;
    };
    const preview = async (bearer = suite.token) =>
      (await get('/closure', bearer).expect(200)).body as {
        legal_entities: Candidate[];
      };
    const close = (
      candidate: Candidate,
      bearer = suite.token,
      overrides: Record<string, unknown> = {},
    ) =>
      request(suite.app.getHttpServer())
        .post('/api/finance/legacy-open-items/closure')
        .set('Authorization', `Bearer ${bearer}`)
        .send({
          legal_entity_id: candidate.legal_entity_id,
          expected_count: candidate.count,
          expected_remaining_amount: candidate.remaining_amount,
          expected_as_of: candidate.as_of,
          ...overrides,
        });
    const documents = () =>
      suite.prisma.legacyDocument.findMany({
        where: { tenant_id: suite.tenant.tenantId },
        select: { id: true, superseded_by_run_id: true },
      });

    it('shows count, sum and snapshot day, then empties list, badge and counter flag without deleting a row', async () => {
      await importSnapshot(SNAPSHOT());
      const admin = await tokenForRole('ADMIN');
      const [candidate, ...rest] = (await preview(admin)).legal_entities;
      expect(rest).toEqual([]);
      expect(candidate).toMatchObject({
        legal_entity_name: LEGAL_ENTITY,
        count: 3,
        remaining_amount: '88.00',
        as_of: day(-1),
      });
      const before = await documents();

      await close(candidate, admin).expect(204);

      const accounting = await tokenForRole('ACCOUNTING');
      const sales = await tokenForRole('SALES');
      const list = (await get('?includeSettled=true', accounting).expect(200))
        .body;
      expect(list).toMatchObject({
        items: [],
        total: 0,
        as_of: null,
        closed: true,
      });
      expect(
        (await get('/customers', accounting).expect(200)).body,
      ).toMatchObject({ items: [], total: 0, as_of: null, closed: true });
      expect(
        (await get('/customer-options', accounting).expect(200)).body.options,
      ).toEqual([]);
      expect(list.totals.remaining_amount).toBe('0.00');
      const summary = await get(
        `/customers/${customerIds.C001}/summary`,
        accounting,
      ).expect(200);
      expect(summary.body).toMatchObject({ count: 0, overdue_count: 0 });
      const flag = await get(
        `/customers/${customerIds.C001}/overdue-flag`,
        sales,
      ).expect(200);
      expect(flag.body.has_overdue).toBe(false);
      const csvExport = await get('/export', accounting).expect(200);
      expect(csvExport.text).not.toContain('OLD-001');

      const after = await documents();
      expect(after.map((doc) => doc.id).sort()).toEqual(
        before.map((doc) => doc.id).sort(),
      );
      expect(after.every((doc) => doc.superseded_by_run_id !== null)).toBe(
        true,
      );
      const audit = await suite.prisma.auditLog.findMany({
        where: {
          tenant_id: suite.tenant.tenantId,
          entity_type: 'LegalEntity',
          entity_id: candidate.legal_entity_id,
          source: 'legacy_open_item_closure',
        },
      });
      expect(audit).toHaveLength(1);
      expect(audit[0].after).toMatchObject({
        closed_count: 3,
        control_sum: '88.00',
        open_items_as_of: day(-1),
      });
      expect((await preview()).legal_entities).toEqual([]);
    });

    it('refuses without a stock and with outdated confirmation numbers, changing nothing', async () => {
      await importSnapshot(SNAPSHOT());
      const [candidate] = (await preview()).legal_entities;
      for (const overrides of [
        { expected_count: 2 },
        { expected_remaining_amount: '1.00' },
        { expected_as_of: day(-2) },
      ]) {
        const refused = await close(candidate, suite.token, overrides).expect(
          409,
        );
        expect(refused.body.code).toBe('LEGACY_OPEN_ITEM_CLOSURE_OUTDATED');
      }
      expect(
        (await documents()).every((doc) => doc.superseded_by_run_id === null),
      ).toBe(true);
      await close(candidate).expect(204);
      const again = await close(candidate).expect(409);
      expect(again.body.code).toBe('LEGACY_OPEN_ITEM_NOTHING_TO_CLOSE');
    });

    it('is for owner and admin only and never reaches another tenant', async () => {
      await importSnapshot(SNAPSHOT());
      const [candidate] = (await preview()).legal_entities;
      for (const role of ['ACCOUNTING', 'SALES', 'TECH'] as const) {
        const token = await tokenForRole(role);
        await get('/closure', token).expect(403);
        await close(candidate, token).expect(403);
      }
      expect((await preview(suite.otherToken)).legal_entities).toEqual([]);
      await close(candidate, suite.otherToken).expect(404);
      expect((await get('').expect(200)).body.items).toHaveLength(3);
    });

    it('keeps a file older than the closed stock from reopening it without confirmation', async () => {
      await importSnapshot(SNAPSHOT());
      const [candidate] = (await preview()).legal_entities;
      await close(candidate).expect(204);
      const job = await open.dryRun(
        csv([item({ external_id: 'OI700', balance_as_of: day(-10) })]),
      );
      const refused = await request(suite.app.getHttpServer())
        .post(`/api/imports/${job.id}/apply`)
        .set('Authorization', `Bearer ${suite.token}`)
        .expect(400);
      expect(refused.body.code).toBe(
        'IMPORT_OLDER_SNAPSHOT_REQUIRES_CONFIRMATION',
      );
      expect((await get('').expect(200)).body.items).toEqual([]);
    });
  });

  describe('sorting, days overdue and age groups (AUT-2983)', () => {
    /** Days past due per group boundary; negative is not yet due. */
    const AGES = [-5, 0, 1, 30, 31, 60, 61, 90, 91, 300];
    const COUNT = 120;

    /** Days relative to the Vienna day, the reference day of the list. */
    const due = (daysPast: number) => addDays(viennaToday(), -daysPast);
    const rows = () =>
      Array.from({ length: COUNT }, (_, index) =>
        item({
          external_id: `S${index}`,
          doc_no: `SORT-${String(index).padStart(3, '0')}`,
          customer_external_id: index % 2 ? 'C002' : 'C001',
          due_date: due(AGES[index % AGES.length]),
          original_amount: '1000.00',
          // 37 is coprime to 120, so every amount 1..120 appears once, unordered.
          remaining_amount: `${((index * 37) % COUNT) + 1}.00`,
        }),
      );

    type Row = {
      doc_no: string;
      customer_name: string;
      due_date: string;
      remaining_amount: string;
      days_overdue: number;
    };

    async function allPages(query: string): Promise<Row[]> {
      const pages = await Promise.all(
        [1, 2, 3].map((page) =>
          get(`?pageSize=50&page=${page}&${query}`).expect(200),
        ),
      );
      return pages.flatMap((response) => response.body.items as Row[]);
    }

    const stored = () =>
      suite.prisma.legacyDocument.findMany({
        where: {
          tenant_id: suite.tenant.tenantId,
          doc_type: 'OPEN_ITEM',
          superseded_by_run_id: null,
        },
        select: { doc_no: true, due_date: true, remaining_amount: true },
      });

    beforeEach(async () => {
      await importSnapshot(rows());
    });

    it('WHEN sorted by remaining THEN the order holds over all pages and the totals equal the database', async () => {
      const amounts = (await stored()).map((row) =>
        Number(row.remaining_amount),
      );
      const desc = await allPages('sort=remaining&direction=desc');
      expect(desc.map((row) => Number(row.remaining_amount))).toEqual(
        [...amounts].sort((a, b) => b - a),
      );
      const asc = await allPages('sort=remaining&direction=asc');
      expect(asc.map((row) => Number(row.remaining_amount))).toEqual(
        [...amounts].sort((a, b) => a - b),
      );
      const body = (await get('?sort=remaining').expect(200)).body;
      expect(Number(body.totals.remaining_amount)).toBe(
        amounts.reduce((sum, value) => sum + value, 0),
      );
    });

    it('WHEN sorted by due date or customer THEN the order holds over all pages and in the CSV', async () => {
      const oldest = await allPages('sort=dueDate&direction=asc');
      expect(oldest).toHaveLength(COUNT);
      const days = oldest.map((row) => row.due_date);
      expect(days).toEqual([...days].sort());
      expect(oldest[0].days_overdue).toBe(300);
      expect(oldest[COUNT - 1].days_overdue).toBe(0);
      const newest = await allPages('sort=dueDate&direction=desc');
      expect(newest.map((row) => row.due_date)).toEqual([...days].reverse());

      const byCustomer = await allPages('sort=customer&direction=desc');
      const names = byCustomer.map((row) => row.customer_name);
      expect(names).toEqual([
        ...Array<string>(60).fill('Beta GmbH'),
        ...Array<string>(60).fill('Alpha GmbH'),
      ]);

      for (const query of [
        'sort=remaining&direction=desc',
        'sort=dueDate&direction=asc',
      ]) {
        const csvText = (await get(`/export?${query}`).expect(200)).text;
        const exported = csvText.trim().split('\r\n').slice(1);
        expect(exported.map((line) => line.split(';')[2])).toEqual(
          (await allPages(query)).map((row) => row.doc_no),
        );
      }
    });

    it('WHEN age groups are read THEN they add up to the overdue sum and each filters its own day range', async () => {
      const today = viennaToday();
      const overdue = (await stored()).filter(
        (row) => row.due_date!.toISOString().slice(0, 10) < today,
      );
      const expected = overdue.reduce(
        (sum, row) => sum + Number(row.remaining_amount),
        0,
      );
      const { aging } = (await get('').expect(200)).body;
      expect(
        Number((await get('').expect(200)).body.totals.overdue_amount),
      ).toBe(expected);
      expect(
        aging.buckets.reduce(
          (sum: number, group: { overdue_amount: string }) =>
            sum + Number(group.overdue_amount),
          0,
        ),
      ).toBe(expected);

      const ranges = {
        DAYS_1_30: [1, 30],
        DAYS_31_60: [31, 60],
        DAYS_61_90: [61, 90],
        DAYS_91_PLUS: [91, 300],
      } as const;
      for (const [bucket, [min, max]] of Object.entries(ranges)) {
        const body = (await get(`?bucket=${bucket}&pageSize=200`).expect(200))
          .body;
        const found = (body.items as Row[]).map((row) => row.days_overdue);
        expect([Math.min(...found), Math.max(...found)]).toEqual([min, max]);
        const group = aging.buckets.find(
          (entry: { bucket: string }) => entry.bucket === bucket,
        );
        expect(body.total).toBe(group.count);
        expect(body.totals.overdue_amount).toBe(group.overdue_amount);
        // Choosing a group does not change the group figures.
        expect(body.aging).toEqual(aging);
      }
      const csvText = (await get('/export?bucket=DAYS_91_PLUS').expect(200))
        .text;
      expect(csvText.trim().split('\r\n')).toHaveLength(
        aging.buckets[3].count + 1,
      );
    });

    it('WHEN another tenant sorts or filters THEN it sees nothing; an unknown sort or group is a 400', async () => {
      const foreign = (
        await get('?sort=dueDate&bucket=DAYS_91_PLUS', suite.otherToken).expect(
          200,
        )
      ).body;
      expect(foreign.total).toBe(0);
      expect(foreign.totals.overdue_amount).toBe('0.00');
      await get('?sort=doc_no').expect(400);
      await get('?bucket=NOT_DUE').expect(400);
      await get('?direction=up').expect(400);
    });
  });

  describe('overdue flag (amount-free)', () => {
    const flagPath = (customerId: string) =>
      `/customers/${customerId}/overdue-flag`;

    it('gives SALES only the flag, and TECH nothing', async () => {
      await importSnapshot(SNAPSHOT());
      const sales = await tokenForRole('SALES');
      const tech = await tokenForRole('TECH');
      for (const token of [undefined, sales]) {
        const body = (await get(flagPath(customerIds.C001), token).expect(200))
          .body;
        expect(body).toEqual({
          customer_id: customerIds.C001,
          has_overdue: true,
          as_of: day(-1),
        });
      }
      await get(flagPath(customerIds.C001), tech).expect(403);
    });

    it.each([
      { balance: 'credit', payment: '-500.00', net: '-485.00', flag: false },
      { balance: 'zero', payment: '-15.00', net: '0.00', flag: false },
      { balance: 'debt', payment: '-5.00', net: '10.00', flag: true },
    ])(
      'nets overdue items against payments: $balance balance gives flag $flag',
      async ({ payment, net, flag }) => {
        await importSnapshot([
          item({ original_amount: '15.00', remaining_amount: '15.00' }),
          item({
            external_id: 'OI006',
            doc_type: 'CREDIT_MEMO',
            doc_no: 'OLD-PAY',
            due_date: '',
            original_amount: payment,
            remaining_amount: payment,
          }),
        ]);
        const sales = await tokenForRole('SALES');
        expect(
          (await get(flagPath(customerIds.C001), sales).expect(200)).body,
        ).toEqual({
          customer_id: customerIds.C001,
          has_overdue: flag,
          as_of: flag ? day(-1) : null,
        });
        expect(
          (
            await get(
              `/overdue-flags?customerIds=${customerIds.C001}`,
              sales,
            ).expect(200)
          ).body,
        ).toEqual({
          customers: flag
            ? [{ customer_id: customerIds.C001, as_of: day(-1) }]
            : [],
        });
        expect(
          (await get(`/customers/${customerIds.C001}/summary`).expect(200))
            .body,
        ).toMatchObject({
          count: 2,
          debit_count: 1,
          overdue_count: 1,
          net_open_amount: net,
        });
      },
    );

    it('counts an overdue open ACP invoice, but no draft, future or paid one', async () => {
      const sales = await tokenForRole('SALES');
      const day = 24 * 60 * 60 * 1000;
      const createInvoice = (status: 'DRAFT' | 'ISSUED', dueInDays: number) =>
        suite.prisma.invoice.create({
          data: {
            tenant_id: suite.tenant.tenantId,
            customer_id: customerIds.C001,
            status,
            date: new Date(),
            due_date: new Date(Date.now() + dueInDays * day),
            total_gross: 120,
            total_net: 100,
            total_tax: 20,
          },
        });
      const flag = async (bearer = sales) =>
        (await get(flagPath(customerIds.C001), bearer).expect(200))
          .body as unknown;
      const no = {
        customer_id: customerIds.C001,
        has_overdue: false,
        as_of: null,
      };

      await createInvoice('DRAFT', -10);
      await createInvoice('ISSUED', 10);
      expect(await flag()).toEqual(no);

      const overdue = await createInvoice('ISSUED', -10);
      expect(await flag()).toEqual({ ...no, has_overdue: true });
      expect(await flag(suite.otherToken)).toEqual(no);

      const tenant = { where: { tenant_id: suite.tenant.tenantId } };
      await suite.prisma.payment.create({
        data: {
          tenant_id: suite.tenant.tenantId,
          site_id: (await suite.prisma.site.findFirstOrThrow(tenant)).id,
          legal_entity_id: (
            await suite.prisma.legalEntity.findFirstOrThrow(tenant)
          ).id,
          invoice_id: overdue.id,
          method: 'CASH',
          status: 'SETTLED',
          currency: 'EUR',
          amount: 120,
          idempotency_key: 'aut2823',
          request_hash: 'aut2823',
        },
      });
      expect(await flag()).toEqual(no);
      // The suite cleanup removes invoices and knows no payments.
      await suite.prisma.payment.deleteMany(tenant);
    });

    it('is false for items that are not overdue or settled, and in another tenant', async () => {
      await importSnapshot([
        ...SNAPSHOT(),
        item({
          external_id: 'OI005',
          doc_no: 'OLD-SETTLED',
          original_amount: '50.00',
          remaining_amount: '0.00',
          customer_external_id: 'C002',
        }),
      ]);
      const sales = await tokenForRole('SALES');
      // C002 has only an item due in the future and a settled overdue one.
      expect(
        (await get(flagPath(customerIds.C002), sales).expect(200)).body,
      ).toEqual({
        customer_id: customerIds.C002,
        has_overdue: false,
        as_of: null,
      });
      expect(
        (await get(flagPath(customerIds.C001), suite.otherToken).expect(200))
          .body,
      ).toEqual({
        customer_id: customerIds.C001,
        has_overdue: false,
        as_of: null,
      });
    });
  });

  describe('overdue flags for a hit list (amount-free, batched)', () => {
    const flagsPath = (...ids: string[]) =>
      `/overdue-flags?customerIds=${ids.join(',')}`;

    it('gives SALES only the overdue customers, TECH nothing, and another tenant nothing', async () => {
      await importSnapshot(SNAPSHOT());
      const sales = await tokenForRole('SALES');
      const tech = await tokenForRole('TECH');
      const path = flagsPath(customerIds.C001, customerIds.C002);
      expect((await get(path, sales).expect(200)).body).toEqual({
        customers: [{ customer_id: customerIds.C001, as_of: day(-1) }],
      });
      await get(path, tech).expect(403);
      expect((await get(path, suite.otherToken).expect(200)).body).toEqual({
        customers: [],
      });
      await get(flagsPath('not-a-uuid'), sales).expect(400);
      await get('/overdue-flags', sales).expect(400);
    });

    it('still includes a customer in legacy credit with an overdue ACP invoice, without a snapshot date', async () => {
      await importSnapshot([
        item({ original_amount: '15.00', remaining_amount: '15.00' }),
        item({
          external_id: 'OI006',
          doc_type: 'CREDIT_MEMO',
          doc_no: 'OLD-PAY',
          due_date: '',
          original_amount: '-500.00',
          remaining_amount: '-500.00',
        }),
      ]);
      await suite.prisma.invoice.create({
        data: {
          tenant_id: suite.tenant.tenantId,
          customer_id: customerIds.C001,
          status: 'ISSUED',
          date: new Date(),
          due_date: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
          total_gross: 120,
          total_net: 100,
          total_tax: 20,
        },
      });
      const sales = await tokenForRole('SALES');
      expect(
        (await get(flagsPath(customerIds.C001), sales).expect(200)).body,
      ).toEqual({
        customers: [{ customer_id: customerIds.C001, as_of: null }],
      });
    });

    it('includes a customer whose only overdue item is an ACP invoice', async () => {
      const sales = await tokenForRole('SALES');
      await importSnapshot(SNAPSHOT());
      const day = 24 * 60 * 60 * 1000;
      await suite.prisma.invoice.create({
        data: {
          tenant_id: suite.tenant.tenantId,
          customer_id: customerIds.C002,
          status: 'ISSUED',
          date: new Date(),
          due_date: new Date(Date.now() - 10 * day),
          total_gross: 120,
          total_net: 100,
          total_tax: 20,
        },
      });
      expect(
        (await get(flagsPath(customerIds.C002), sales).expect(200)).body,
      ).toEqual({
        customers: [{ customer_id: customerIds.C002, as_of: null }],
      });
    });
  });

  it('signals one publish with one event, only to members of the tenant who may read the open items (AUT-2985)', async () => {
    await suite.app.listen(0);
    const baseUrl = (await suite.app.getUrl()).replace('[::1]', '127.0.0.1');
    const other = await createE2eTenant(
      suite.app,
      suite.prisma,
      'aut2985-other',
    );
    const bearer = (role: 'ACCOUNTING' | 'SALES' | 'TECH') =>
      createMemberBearer(
        suite.prisma,
        suite.app.get(AuthService),
        { ...suite.tenant, firebaseUid: '', email: '', role },
        role,
      );
    const clients = {
      admin: await listen(baseUrl, suite.token),
      accounting: await listen(baseUrl, await bearer('ACCOUNTING')),
      sales: await listen(baseUrl, await bearer('SALES')),
      tech: await listen(baseUrl, await bearer('TECH')),
      stranger: await listen(baseUrl, other.authToken),
    };
    try {
      await importSnapshot(SNAPSHOT());
      // The events are sent after the apply; give a second or a wrong recipient the time to show up.
      await new Promise((resolve) => setTimeout(resolve, 1_000));

      const run = await suite.prisma.migrationRun.findFirstOrThrow({
        where: { tenant_id: suite.tenant.tenantId },
        select: { id: true },
      });
      const expected = {
        type: 'LEGACY_OPEN_ITEM_SNAPSHOT',
        action: 'UPDATED',
        entityId: run.id,
        asOf: day(-1),
        timestamp: expect.any(String) as string,
      };
      expect(clients.admin.events).toEqual([expected]);
      expect(clients.accounting.events).toEqual([expected]);
      expect(clients.sales.events).toEqual([]);
      expect(clients.tech.events).toEqual([]);
      expect(clients.stranger.events).toEqual([]);
    } finally {
      for (const client of Object.values(clients)) client.socket.disconnect();
      await cleanupTestTenantGraph(suite.prisma, other.tenantId);
    }
  });
});
