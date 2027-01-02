import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { parseCanonicalMigrationCsv } from '../src/import/migration-csv-parse.util.js';
import { computeMigrationStockValue } from '../src/import/migration-stock-value.util.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
} from './tenant-test-utils.js';

const SOURCE = 'synthetic-import';
const FIXTURE_MANIFEST = JSON.parse(
  readFileSync(
    join(process.cwd(), 'test/fixtures/migration-csv-v1/manifest.json'),
    'utf8',
  ),
) as Record<string, any>;
const CUTOVER: string = FIXTURE_MANIFEST.cutover_date;
const REFERENCE = `migration-opening:${CUTOVER}`;
const HEADERS = [
  'external_id',
  'part_external_id',
  'site_code',
  'bin_code',
  'quantity',
  'unit_cost',
];
const PART_HEADERS = ['external_id', 'sku', 'name', 'unit', 'retail_price'];

type StockRow = Record<(typeof HEADERS)[number], string>;

function stockRow(overrides: Partial<StockRow> = {}): StockRow {
  return {
    external_id: 'OPEN-1',
    part_external_id: 'PART-1',
    site_code: 'MAIN',
    bin_code: 'OPEN-A1',
    quantity: '10.000',
    unit_cost: '2.50',
    ...overrides,
  };
}

function toCsv(rows: StockRow[]): Buffer {
  const lines = [
    HEADERS.join(','),
    ...rows.map((row) => HEADERS.map((header) => row[header]).join(',')),
  ];
  return Buffer.from(`${lines.join('\n')}\n`, 'utf8');
}

function dayBefore(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - days);
  return value.toISOString().slice(0, 10);
}

function manifestFor(csv: Buffer, rowCount: number, cutover = CUTOVER) {
  const base = FIXTURE_MANIFEST;
  return {
    ...base,
    cutover_date: cutover,
    files: [
      {
        name: 'stock_opening.csv',
        sha256: createHash('sha256').update(csv).digest('hex'),
        row_count: rowCount,
      },
    ],
    control_totals: {
      ...base.control_totals,
      counts_by_type: { stock_opening: rowCount },
      stock_value: computeMigrationStockValue(parseCanonicalMigrationCsv(csv)),
    },
  };
}

describe('Stock opening import (e2e)', () => {
  const suite = setupImportE2eSuite('aut626-stock');
  const parts = createImportTestClient(suite, {
    entityType: 'PART',
    sourceSystem: SOURCE,
    headers: PART_HEADERS,
    auditEntityTypes: ['CatalogItem'],
  });
  const mapping = Object.fromEntries(HEADERS.map((h) => [h, h]));
  let siteId: string;
  let partIds: Record<string, string>;

  function upload(
    rows: StockRow[],
    options: Record<string, unknown> = {},
    cutover = CUTOVER,
  ) {
    const csv = toCsv(rows);
    return request(suite.app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${suite.token}`)
      .field('entityType', 'STOCK_OPENING_BALANCE')
      .field('sourceSystem', SOURCE)
      .field('mapping', JSON.stringify(mapping))
      .field(
        'options',
        JSON.stringify({
          migration_manifest: manifestFor(csv, rows.length, cutover),
          ...options,
        }),
      )
      .attach('file', csv, 'stock_opening.csv');
  }

  async function dryRun(rows: StockRow[], options = {}, cutover = CUTOVER) {
    const response = await upload(rows, options, cutover);
    expect(response.status).toBe(201);
    expect(response.body.status).toBe('DRY_RUN_DONE');
    return response.body;
  }

  async function apply(jobId: string) {
    await request(suite.app.getHttpServer())
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(202);
    const response = await request(suite.app.getHttpServer())
      .get(`/api/imports/${jobId}`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(200);
    expect(response.body.status).toBe('APPLIED');
    return response.body;
  }

  async function openingRows(partExternalId = 'PART-1') {
    return suite.prisma.inventoryTransaction.findMany({
      where: {
        tenant_id: suite.tenant.tenantId,
        item_id: partIds[partExternalId],
        type: 'INITIAL_BALANCE',
      },
      orderBy: { seq: 'asc' },
    });
  }

  async function onHand(partExternalId: string, code: string) {
    const location = await suite.prisma.storageLocation.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, code },
    });
    const stock = await suite.prisma.inventoryStock.findFirst({
      where: {
        tenant_id: suite.tenant.tenantId,
        catalog_item_id: partIds[partExternalId],
        location_id: location.id,
      },
    });
    return stock ? Number(stock.quantity_on_hand) : null;
  }

  beforeEach(async () => {
    await Promise.all(
      [suite.tenant, suite.otherTenant].map(({ tenantId }) =>
        createTenantAwarePrisma(suite.basePrisma, tenantId).importSource.create(
          { data: { tenant_id: tenantId, key: SOURCE, label: 'Source' } },
        ),
      ),
    );
    const site = await suite.prisma.site.findFirstOrThrow({
      where: { code: 'MAIN' },
    });
    siteId = site.id;
    await suite.prisma.storageLocation.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        site_id: siteId,
        code: 'EXIST-B1',
        name: 'Existing bin',
        type: 'bin',
      },
    });
    const job = await parts.dryRun([
      {
        external_id: 'PART-1',
        sku: 'SYN-001',
        name: 'Synthetic filter',
        unit: 'pcs',
        retail_price: '9.90',
      },
      {
        external_id: 'PART-2',
        sku: 'SYN-002',
        name: 'Synthetic belt',
        unit: 'pcs',
        retail_price: '19.90',
      },
    ]);
    await parts.applyJob(job.id);
    const items = await suite.prisma.catalogItem.findMany({
      where: { tenant_id: suite.tenant.tenantId },
    });
    partIds = {
      'PART-1': items.find((i) => i.sku === 'SYN-001')!.id,
      'PART-2': items.find((i) => i.sku === 'SYN-002')!.id,
    };
  });

  const baseRows = () => [
    stockRow(),
    stockRow({
      external_id: 'OPEN-2',
      part_external_id: 'PART-2',
      bin_code: 'EXIST-B1',
      quantity: '4.000',
      unit_cost: '10.00',
    }),
  ];

  it('posts opening balances on the cutover date, creates the bin and replays as a no-op', async () => {
    const job = await dryRun(baseRows());
    expect(job.totals).toMatchObject({
      create: 2,
      update: 0,
      skip: 0,
      error: 0,
    });
    expect(job.totals.stock_value).toEqual({
      total: '65.00',
      control: '65.00',
      difference: '0.00',
    });

    const stored = await request(suite.app.getHttpServer())
      .get(`/api/imports/${job.id}`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(200);
    expect(stored.body.totals.stock_value).toEqual(job.totals.stock_value);

    await apply(job.id);

    expect(await onHand('PART-1', 'OPEN-A1')).toBe(10);
    expect(await onHand('PART-2', 'EXIST-B1')).toBe(4);
    const created = await suite.prisma.storageLocation.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, code: 'OPEN-A1' },
    });
    expect(created).toMatchObject({ site_id: siteId, type: 'bin' });
    const [posting] = await openingRows();
    expect(posting).toMatchObject({ reference_id: REFERENCE, site_id: siteId });
    expect(Number(posting.cost_basis)).toBe(2.5);

    const replay = await dryRun(baseRows());
    expect(replay.totals).toMatchObject({
      create: 0,
      update: 0,
      skip: 2,
      error: 0,
    });
    await apply(replay.id);
    expect(await openingRows()).toHaveLength(1);
    const location = await suite.prisma.storageLocation.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, code: 'OPEN-A1' },
    });
    const keys = await suite.prisma.externalIdMapping.findMany({
      where: {
        tenant_id: suite.tenant.tenantId,
        entity_type: 'STOCK_OPENING_BALANCE',
      },
    });
    expect(keys.map((key) => key.external_id)).toContain(
      `${partIds['PART-1']}|${location.id}|${CUTOVER}`,
    );
    expect(keys).toHaveLength(2);
    expect(keys.find((key) => key.entity_id === location.id)?.external_id).toBe(
      `${partIds['PART-1']}|${location.id}|${CUTOVER}`,
    );
    expect(await onHand('PART-1', 'OPEN-A1')).toBe(10);
  });

  it('posts only the delta of a changed rehearsal quantity', async () => {
    await apply((await dryRun(baseRows())).id);
    const rows = baseRows();
    rows[0] = stockRow({ quantity: '13.000' });

    const job = await dryRun(rows);
    expect(job.totals).toMatchObject({
      create: 0,
      update: 1,
      skip: 1,
      error: 0,
    });
    await apply(job.id);

    const postings = await openingRows();
    expect(postings.map((p) => Number(p.quantity))).toEqual([10, 3]);
    expect(await onHand('PART-1', 'OPEN-A1')).toBe(13);
  });

  it('refuses a delta after another movement and blocks a cost-only change', async () => {
    await apply((await dryRun(baseRows())).id);
    const location = await suite.prisma.storageLocation.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, code: 'OPEN-A1' },
    });
    await suite.prisma.inventoryTransaction.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        site_id: siteId,
        item_id: partIds['PART-1'],
        location_id: location.id,
        quantity: -1,
        type: 'SALE_ISSUE',
        reference_id: 'SYN-SALE-1',
      },
    });

    const moved = await dryRun([
      stockRow({ quantity: '12.000' }),
      baseRows()[1],
    ]);
    expect(moved.totals).toMatchObject({ error: 1, skip: 1 });
    const [movedRow] = (
      await request(suite.app.getHttpServer())
        .get(`/api/imports/${moved.id}/rows?limit=10`)
        .set('Authorization', `Bearer ${suite.token}`)
        .expect(200)
    ).body.data;
    expect(movedRow.errors[0].code).toBe('IMPORT_MOVEMENT_AFTER_OPENING');

    const cost = await dryRun([
      baseRows()[0],
      stockRow({ ...baseRows()[1], unit_cost: '11.00' }),
    ]);
    expect(cost.totals).toMatchObject({ error: 1, skip: 1 });
  });

  async function setUnit(partExternalId: string, unit: string) {
    await suite.prisma.catalogItem.update({
      where: { id: partIds[partExternalId] },
      data: { unit },
    });
  }

  async function rowsOf(jobId: string) {
    const response = await request(suite.app.getHttpServer())
      .get(`/api/imports/${jobId}/rows?limit=10`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(200);
    return response.body.data;
  }

  it('marks a fraction on a piece item in a mixed file and posts the other rows (AUT-4305)', async () => {
    await setUnit('PART-1', 'Stk');
    await setUnit('PART-2', 'l');
    const job = await dryRun([
      stockRow({ quantity: '4.500' }),
      stockRow({
        external_id: 'OPEN-2',
        part_external_id: 'PART-2',
        bin_code: 'EXIST-B1',
        quantity: '4.125',
      }),
      stockRow({
        external_id: 'OPEN-3',
        bin_code: 'EXIST-B1',
        quantity: '3.000',
      }),
    ]);
    expect(job.totals).toMatchObject({ create: 2, error: 1 });
    const [bad] = await rowsOf(job.id);
    expect(bad.errors).toEqual([
      expect.objectContaining({
        code: 'IMPORT_QUANTITY_NOT_WHOLE',
        params: { row: '1', sku: 'SYN-001', unit: 'Stk', quantity: '4.5' },
      }),
    ]);

    await apply(job.id);

    expect(await onHand('PART-2', 'EXIST-B1')).toBe(4.125);
    expect(await onHand('PART-1', 'EXIST-B1')).toBe(3);
  });

  it('keeps a domain error during apply to its row (AUT-4305)', async () => {
    await setUnit('PART-2', 'l');
    const job = await dryRun([
      stockRow({
        external_id: 'OPEN-2',
        part_external_id: 'PART-2',
        bin_code: 'EXIST-B1',
        quantity: '4.500',
      }),
      stockRow(),
    ]);
    expect(job.totals).toMatchObject({ create: 2, error: 0 });
    // The unit changes between dry run and apply, so only the ledger can reject the row.
    await setUnit('PART-2', 'Stk');

    await apply(job.id);

    const [failed, posted] = await rowsOf(job.id);
    expect(failed.errors[0].code).toBe('STOCK_QUANTITY_NOT_WHOLE');
    expect(posted.errors).toEqual([]);
    expect(await onHand('PART-2', 'EXIST-B1')).toBeNull();
    expect(await onHand('PART-1', 'OPEN-A1')).toBe(10);
  });

  it('errors on an unknown part and maps missing bins to a default location', async () => {
    const unknown = await dryRun([
      stockRow({ external_id: 'OPEN-X', part_external_id: 'PART-404' }),
    ]);
    expect(unknown.totals).toMatchObject({ create: 0, error: 1 });

    const mapped = await dryRun([stockRow({ bin_code: 'NOT-THERE' })], {
      missing_bin_mode: 'default_location',
      default_location_code: 'EXIST-B1',
    });
    await apply(mapped.id);
    expect(await onHand('PART-1', 'EXIST-B1')).toBe(10);
    expect(
      await suite.prisma.storageLocation.count({
        where: { tenant_id: suite.tenant.tenantId, code: 'NOT-THERE' },
      }),
    ).toBe(0);
  });

  const EARLIER = dayBefore(CUTOVER, 30);
  const OTHER_DATE = 'IMPORT_OPENING_OTHER_CUTOVER_DATE';

  it('refuses a second opening with another cutover date and names it (AUT-4482)', async () => {
    await apply((await dryRun(baseRows(), {}, EARLIER)).id);

    const second = await dryRun([
      ...baseRows(),
      // Another location of the same part is not affected.
      stockRow({ external_id: 'OPEN-3', bin_code: 'EXIST-B1' }),
      // Neither is another part at that bin.
      stockRow({ external_id: 'OPEN-4', part_external_id: 'PART-2' }),
    ]);
    expect(second.totals).toMatchObject({
      create: 2,
      error: 2,
      opening_other_date: { rows: 2, cutover_dates: [EARLIER] },
    });
    const [first] = await rowsOf(second.id);
    expect(first.errors).toEqual([
      expect.objectContaining({ code: OTHER_DATE, params: { date: EARLIER } }),
    ]);
    await apply(second.id);
    expect(await onHand('PART-1', 'OPEN-A1')).toBe(10);
    expect(await onHand('PART-2', 'EXIST-B1')).toBe(4);
    expect(await onHand('PART-1', 'EXIST-B1')).toBe(10);
    expect(await onHand('PART-2', 'OPEN-A1')).toBe(10);
  });

  it('notices an opening booked between dry run and apply (AUT-4482)', async () => {
    const pending = await dryRun(baseRows());
    expect(pending.totals).toMatchObject({ create: 2, error: 0 });
    // The bin must exist for both jobs to see the same location.
    await apply((await dryRun(baseRows(), {}, EARLIER)).id);

    await apply(pending.id);

    const rows = await rowsOf(pending.id);
    expect(rows.map((r: any) => r.errors[0]?.code)).toEqual([
      OTHER_DATE,
      OTHER_DATE,
    ]);
    expect(await onHand('PART-1', 'OPEN-A1')).toBe(10);
    expect(await onHand('PART-2', 'EXIST-B1')).toBe(4);
  });

  it('accepts another cutover date after counter entries (AUT-4482)', async () => {
    await apply((await dryRun(baseRows(), {}, EARLIER)).id);
    const zeroed = baseRows().map((r) => ({ ...r, quantity: '0.000' }));
    await apply((await dryRun(zeroed, {}, EARLIER)).id);

    const job = await dryRun(baseRows());
    expect(job.totals).toMatchObject({ error: 0 });
    expect(job.totals.opening_other_date).toBeUndefined();
    await apply(job.id);
    expect(await onHand('PART-1', 'OPEN-A1')).toBe(10);
  });

  describe('without a migration manifest (AUT-4307)', () => {
    const uploadPlain = (options: Record<string, unknown>) =>
      request(suite.app.getHttpServer())
        .post('/api/imports')
        .set('Authorization', `Bearer ${suite.token}`)
        .field('entityType', 'STOCK_OPENING_BALANCE')
        .field('sourceSystem', SOURCE)
        .field('mapping', JSON.stringify(mapping))
        .field('options', JSON.stringify(options))
        .attach(
          'file',
          Buffer.from(
            `${HEADERS.join(';')}\nOPEN-1;PART-1;MAIN;OPEN-A1;2,5;12,50\n`,
          ),
          'stock_opening.csv',
        );

    it('reads German numbers, shows the stock value and posts on the chosen date', async () => {
      await suite.prisma.catalogItem.update({
        where: { id: partIds['PART-1'] },
        data: { unit: 'l' },
      });
      const response = await uploadPlain({ cutover_date: CUTOVER });
      expect(response.status).toBe(201);
      expect(response.body.totals).toMatchObject({ create: 1, error: 0 });
      expect(response.body.totals.stock_value).toEqual({
        total: '31.25',
        control: null,
        difference: null,
      });
      expect(response.body.options.cutover_date).toBe(CUTOVER);

      await apply(response.body.id);

      const [posting] = await openingRows();
      expect(posting.reference_id).toBe(REFERENCE);
      expect(Number(posting.quantity)).toBe(2.5);
      expect(Number(posting.cost_basis)).toBe(12.5);
    });

    it.each([
      [
        { cutover_date: `${CUTOVER.slice(0, 4)}-02-30` },
        'IMPORT_INVALID_CUTOVER_DATE',
      ],
      [{ cutover_dat: CUTOVER }, 'IMPORT_UNKNOWN_OPTIONS'],
    ])('refuses %p with 400 %s', async (options, code) => {
      const response = await uploadPlain(options);
      expect(response.status).toBe(400);
      expect(response.body.code).toBe(code);
    });

    it('refuses a date that contradicts the manifest', async () => {
      const response = await upload(baseRows(), {
        cutover_date: dayBefore(CUTOVER, 1),
      });
      expect(response.status).toBe(400);
      expect(response.body.code).toBe('IMPORT_CUTOVER_DATE_CONFLICT');
    });
  });

  it('hides jobs from other tenants', async () => {
    const job = await dryRun(baseRows());
    await request(suite.app.getHttpServer())
      .get(`/api/imports/${job.id}`)
      .set('Authorization', `Bearer ${suite.otherToken}`)
      .expect(404);
  });

  it('forbids applying for a non-admin role', async () => {
    const job = await dryRun(baseRows());
    await suite.prisma.tenantMember.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { role: 'SALES' },
    });
    const salesToken = createTestAuthToken(suite.app.get(AuthService), {
      ...suite.tenant,
      role: 'SALES',
    });
    await request(suite.app.getHttpServer())
      .post(`/api/imports/${job.id}/apply`)
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(403);
  });
});
