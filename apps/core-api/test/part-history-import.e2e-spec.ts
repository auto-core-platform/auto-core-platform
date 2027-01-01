import request from 'supertest';
import { siteDay } from '../src/common/i18n/vienna-date-time.js';
import { addIsoDays } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import { resolveTestMainSiteId } from './tenant-test-utils.js';

const SOURCE = 'legacy-dms';
const DATE_HEADERS = [
  'part_number',
  'site_code',
  'last_issue_date',
  'last_receipt_date',
  'first_receipt_date',
];
const MONTH_HEADERS = ['part_number', 'site_code', 'month', 'quantity'];
const SIX_YEARS = 2_190;

/** The month `back` months before the month of a day; negative is later. */
function monthBefore(day: string, back: number): string {
  const [year, month] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 - back, 1))
    .toISOString()
    .slice(0, 7);
}

describe('Part history import (AUT-4904, e2e)', () => {
  const suite = setupImportE2eSuite('aut4904-history');
  const client = (
    entityType: 'PART_SITE_HISTORY' | 'PART_SITE_MONTHLY_QUANTITY',
    headers: string[],
  ) =>
    createImportTestClient(suite, {
      entityType,
      sourceSystem: SOURCE,
      headers,
      auditEntityTypes: ['CatalogItem'],
    });
  const dates = client('PART_SITE_HISTORY', DATE_HEADERS);
  const months = client('PART_SITE_MONTHLY_QUANTITY', MONTH_HEADERS);

  /** As a buffer: the test serializer would put a quote before a minus. */
  const monthFile = (rows: string[][]) =>
    Buffer.from(
      `${[MONTH_HEADERS, ...rows].map((row) => row.join(';')).join('\n')}\n`,
      'utf8',
    );

  const get = async (path: string) =>
    (
      await request(suite.app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${suite.token}`)
        .expect(200)
    ).body;

  /** A part with an opening stock of today. */
  async function createPart(sku: string, siteId: string, today: string) {
    const { tenantId } = suite.tenant;
    const site = await suite.prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, id: siteId },
    });
    const part = await suite.prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku,
        name: `Part ${sku}`,
        unit: 'pcs',
        retail_price: 10,
      },
    });
    const bin = await suite.prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: `BIN-${sku}`,
        name: `Bin ${sku}`,
        type: 'bin',
      },
    });
    await suite.prisma.inventoryTransaction.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        item_id: part.id,
        location_id: bin.id,
        quantity: 10,
        cost_basis: 4,
        type: 'INITIAL_BALANCE',
        reference_id: `migration-opening:${today}`,
      },
    });
    await suite.prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: part.id,
        location_id: bin.id,
        quantity_on_hand: 10,
      },
    });
    await suite.prisma.inventoryValuation.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: site.legal_entity_id,
        catalog_item_id: part.id,
        average_unit_cost: 4,
        valued_quantity: 10,
      },
    });
    return part.id;
  }

  async function stockState() {
    const where = { tenant_id: suite.tenant.tenantId };
    return {
      ledger: await suite.prisma.inventoryTransaction.findMany({
        where,
        orderBy: { id: 'asc' },
      }),
      stocks: await suite.prisma.inventoryStock.findMany({
        where,
        orderBy: { id: 'asc' },
      }),
      valuations: await suite.prisma.inventoryValuation.findMany({
        where,
        orderBy: { id: 'asc' },
      }),
    };
  }

  let siteId: string;
  let today: string;
  let soldOn: string;
  let receivedOn: string;
  let lastMonth: string;
  let monthBeforeLast: string;
  let oldPartId: string;

  beforeEach(async () => {
    siteId = await resolveTestMainSiteId(
      suite.basePrisma,
      suite.tenant.tenantId,
    );
    today = siteDay(new Date());
    soldOn = addIsoDays(today, -SIX_YEARS);
    receivedOn = addIsoDays(today, -SIX_YEARS - 100);
    lastMonth = monthBefore(today, 1);
    monthBeforeLast = monthBefore(today, 2);
    oldPartId = await createPart('OLD-1', siteId, today);
    await createPart('NEW-1', siteId, today);
  });

  const dateRow = (lastIssue: string) => ({
    part_number: 'OLD-1',
    site_code: 'MAIN',
    last_issue_date: lastIssue,
    last_receipt_date: receivedOn,
    first_receipt_date: receivedOn,
  });

  /** Both files for OLD-1; the last month row is after the cutover. */
  async function importHistory() {
    const dateJob = await dates.dryRun([dateRow(soldOn)]);
    await dates.applyWithTotals(dateJob, { create: 1, error: 0 });
    const monthJob = await months.dryRun(
      monthFile([
        ['OLD-1', 'MAIN', lastMonth, '12'],
        ['OLD-1', 'MAIN', monthBeforeLast, '-3'],
        ['OLD-1', 'MAIN', monthBefore(today, -1), '5'],
      ]),
    );
    await months.applyWithTotals(monthJob, { create: 2, error: 1 });
    return monthJob.id;
  }

  const movementSummary = async () =>
    (await get(`/api/inventory/${oldPartId}`)).movement_summary;

  it('takes over dates and months without touching the stock, and refuses a month after the cutover', async () => {
    const before = await stockState();
    const monthJobId = await importHistory();

    expect(
      (await months.rowsOf(monthJobId)).map((row) =>
        row.errors.map((issue) => issue.code),
      ),
    ).toEqual([[], [], ['IMPORT_PART_HISTORY_AFTER_CUTOVER']]);
    expect(await stockState()).toEqual(before);
  });

  it('shows the values in the slow mover list and on the part', async () => {
    await importHistory();

    const report = await get(
      `/api/reports/workshop-kpis?siteId=${siteId}&from=${addIsoDays(today, -30)}&to=${today}&groupBy=week`,
    );
    expect(report.parts_turnover.slow_movers).toEqual([
      expect.objectContaining({
        sku: 'OLD-1',
        days_since_last_issue: SIX_YEARS,
        last_issue_unknown: false,
        last_receipt_date: receivedOn,
      }),
      expect.objectContaining({
        sku: 'NEW-1',
        days_since_last_issue: null,
        last_issue_unknown: true,
        last_receipt_date: null,
      }),
    ]);
    expect(await movementSummary()).toEqual({
      last_issue: { acp: null, before_acp: soldOn },
      last_receipt: { acp: null, before_acp: receivedOn },
      first_receipt: { acp: null, before_acp: receivedOn },
      months: [
        { month: lastMonth, acp: '0.000', before_acp: '12.000' },
        { month: monthBeforeLast, acp: '0.000', before_acp: '-3.000' },
      ],
    });
  });

  it('replaces, removes and skips values with a second import, without touching the stock', async () => {
    const before = await stockState();
    await importHistory();

    const soldLater = addIsoDays(soldOn, 10);
    const secondDates = await dates.dryRun([dateRow(soldLater)]);
    await dates.applyWithTotals(secondDates, { update: 1, error: 0 });
    const secondMonths = await months.dryRun(
      monthFile([
        ['OLD-1', 'MAIN', lastMonth, '7,5'],
        ['OLD-1', 'MAIN', monthBeforeLast, 'löschen'],
      ]),
    );
    await months.applyWithTotals(secondMonths, { update: 2, error: 0 });
    expect(await movementSummary()).toMatchObject({
      last_issue: { acp: null, before_acp: soldLater },
      months: [{ month: lastMonth, acp: '0.000', before_acp: '7.500' }],
    });

    const repeated = await months.dryRun(
      monthFile([['OLD-1', 'MAIN', lastMonth, '7,5']]),
    );
    await months.applyWithTotals(repeated, { update: 0, skip: 1 });
    expect(await stockState()).toEqual(before);
  });
});
