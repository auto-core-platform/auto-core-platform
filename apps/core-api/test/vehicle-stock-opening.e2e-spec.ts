import request from 'supertest';
import { ImportEntityType } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import { createMemberBearer } from './tenant-test-utils.js';
import { closeFinancePeriod } from './accounting-export-test-utils.js';

const DAY_MS = 86_400_000;
const viennaDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Vienna',
});
// The app counts days in Vienna, which is a day ahead of UTC just after midnight.
const daysAgo = (days: number) =>
  new Date(Date.parse(viennaDay.format(new Date())) - days * DAY_MS)
    .toISOString()
    .slice(0, 10);

const STOCK_HEADERS = [
  'external_id',
  'vehicle_external_id',
  'site_code',
  'inventory_role',
  'tax_basis',
  'received_on',
  'purchase_price',
  'seller_vendor_external_id',
  'seller_customer_external_id',
  'seller_invoice_number',
];
const COST_HEADERS = [
  'external_id',
  'opening_external_id',
  'posting_date',
  'amount',
  'cost_category',
];

// Committing a sale invoice needs the branded writer, as in CI.
process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';

describe('Vehicle stock opening import (e2e, AUT-4384)', () => {
  let suite: VehicleStockSuite;
  const vehicleIds = new Map<string, string>();
  const received = daysAgo(100);

  const stockRows = [
    // external_id, vehicle, site, kind, tax basis, received, price, vendor, customer, invoice
    [
      'B-1',
      'V-1',
      'MAIN',
      'USED',
      'VAT_SHOWN',
      received,
      '24000',
      'L-1',
      '',
      'RE-1',
    ],
    [
      'B-2',
      'V-2',
      'MAIN',
      'USED',
      'PRIVATE_SELLER',
      received,
      '10000',
      '',
      'C-1',
      '',
    ],
    [
      'B-3',
      'V-3',
      'MAIN',
      'USED',
      'EU_TAX_FREE',
      received,
      '0',
      '',
      '',
      'RE-3',
    ],
    [
      'B-4',
      'V-4',
      'MAIN',
      'DEMO',
      'VAT_SHOWN',
      received,
      '24000',
      'L-1',
      '',
      'RE-4',
    ],
  ];
  const costRows = [
    ['K-1', 'B-2', daysAgo(50), '500', 'PAINT'],
    ['K-2', 'B-4', daysAgo(40), '-3000', 'DEPRECIATION'],
    ['K-3', 'B-3', daysAgo(30), '500', 'TRANSPORT'],
  ];

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    const { prisma, tenantId } = suite;
    const job = await suite.prisma.importJob.create({
      data: {
        tenant_id: tenantId,
        entity_type: ImportEntityType.VEHICLE,
        source_system: 'legacy-dms',
        file_name: 'vehicles.csv',
        file_sha256: 'seed',
        mapping_json: {},
        options_json: {},
        totals_json: {},
      },
    });
    const map = (type: ImportEntityType, externalId: string, id: string) =>
      prisma.externalIdMapping.create({
        data: {
          tenant_id: tenantId,
          entity_type: type,
          source_system: 'legacy-dms',
          external_id: externalId,
          entity_id: id,
          first_seen_import_job_id: job.id,
        },
      });
    for (const key of ['V-1', 'V-2', 'V-3', 'V-4']) {
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          make: 'Volkswagen',
          model: 'Golf',
          year: key === 'V-4' ? 0 : 2019,
          vin: vin(`OPEN${key}`),
          // The owner vehicles.csv brought along; the stock import ends it.
          customer_id: key === 'V-1' ? suite.sellerCustomerId : null,
        },
      });
      vehicleIds.set(key, vehicle.id);
      await map(ImportEntityType.VEHICLE, key, vehicle.id);
    }
    await map(ImportEntityType.VENDOR, 'L-1', suite.vendorId);
    await map(ImportEntityType.CUSTOMER, 'C-1', suite.sellerCustomerId);
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  const bearer = () => `Bearer ${suite.authToken}`;
  const post = (path: string) =>
    request(suite.app.getHttpServer())
      .post(`/api${path}`)
      .set('Authorization', bearer());

  function dryRun(type: ImportEntityType, headers: string[], rows: string[][]) {
    return post('/imports')
      .field('entityType', type)
      .field('sourceSystem', 'legacy-dms')
      .field(
        'mapping',
        JSON.stringify(Object.fromEntries(headers.map((key) => [key, key]))),
      )
      .field('options', JSON.stringify({}))
      .attach(
        'file',
        // Written by hand: serializeCsv quotes a leading minus against formula injection.
        Buffer.from(
          [headers, ...rows].map((row) => row.join(';')).join('\n'),
          'utf8',
        ),
        `${type.toLowerCase()}.csv`,
      )
      .expect(201);
  }

  async function importFile(
    type: ImportEntityType,
    headers: string[],
    rows: string[][],
  ) {
    const job = await dryRun(type, headers, rows);
    await post(`/imports/${job.body.id}/apply`).expect(202);
    return job.body;
  }

  const importStock = (rows = stockRows) =>
    importFile(ImportEntityType.VEHICLE_STOCK_OPENING, STOCK_HEADERS, rows);
  const importCosts = (rows = costRows) =>
    importFile(ImportEntityType.VEHICLE_STOCK_OPENING_COST, COST_HEADERS, rows);

  const openingPurchase = (key: string) =>
    suite.prisma.vehiclePurchase.findFirstOrThrow({
      where: {
        tenant_id: suite.tenantId,
        vehicle_id: vehicleIds.get(key),
        status: 'RECEIVED',
      },
    });
  const stockVehicle = (key: string) =>
    suite.prisma.vehicle.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, id: vehicleIds.get(key) },
    });

  async function sell(key: string, price: number) {
    const sale = await post('/vehicle-sales')
      .send({
        vehicle_id: vehicleIds.get(key),
        customer_id: suite.buyerId,
        sale_price: price,
      })
      .expect(201);
    return post(`/vehicle-sales/${sale.body.id}/finalize`);
  }

  const saleFigures = (key: string) =>
    suite.prisma.vehicleSale.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, vehicle_id: vehicleIds.get(key) },
      select: {
        cost_basis_snapshot: true,
        purchase_price_snapshot: true,
        margin_vat_snapshot: true,
        input_vat_snapshot: true,
      },
    });

  it('shows count and value in the dry run and refuses a row without tax basis', async () => {
    const bad = [...stockRows[1]];
    bad[4] = '';

    // AUT-4697: V-1 still has a payer; the dry run says that it ends.
    await suite.prisma.vehicleParty.create({
      data: {
        tenant_id: suite.tenantId,
        vehicle_id: vehicleIds.get('V-1') as string,
        customer_id: suite.sellerCustomerId,
        role: 'BILL_TO',
        source: 'MANUAL',
      },
    });

    const job = await dryRun(
      ImportEntityType.VEHICLE_STOCK_OPENING,
      STOCK_HEADERS,
      [stockRows[0], bad, stockRows[2]],
    );

    expect(job.body.totals.vehicle_stock.ended_parties).toBe(1);

    expect(job.body.totals).toMatchObject({ create: 2, error: 1 });
    expect(job.body.totals.vehicle_stock.groups).toEqual([
      expect.objectContaining({
        tax_basis: 'EU_TAX_FREE',
        count: 1,
        without_price: 1,
      }),
      expect.objectContaining({
        tax_basis: 'VAT_SHOWN',
        count: 1,
        purchase_price: '24000.00',
        net_value: '20000.00',
      }),
    ]);
    expect(job.body.totals.vehicle_stock.cars_without_price).toEqual([
      expect.objectContaining({ external_id: 'B-3', days_in_stock: 100 }),
    ]);
  });

  it('creates each car and cost once, also when the files are imported again', async () => {
    await importStock();
    await importCosts();
    const again = await importStock();
    const costsAgain = await importCosts();

    expect(again.totals).toMatchObject({ create: 0, skip: 4 });
    expect(
      await suite.prisma.vehicleParty.count({
        where: {
          vehicle_id: vehicleIds.get('V-1'),
          role: 'BILL_TO',
          valid_to: null,
        },
      }),
    ).toBe(0);
    expect(costsAgain.totals).toMatchObject({ create: 0, skip: 3 });
    const vehicle = await stockVehicle('V-2');
    expect(vehicle).toMatchObject({
      stock_status: 'IN_STOCK',
      tax_scheme: 'MARGIN',
      customer_id: null,
    });
    expect(Number(vehicle.stock_cost_basis)).toBe(10500);
    expect(vehicle.stock_received_at?.toISOString().slice(0, 10)).toBe(
      received,
    );
    expect(Number((await stockVehicle('V-4')).stock_cost_basis)).toBe(21000);
    expect((await stockVehicle('V-1')).customer_id).toBeNull();
    expect((await openingPurchase('V-1')).previous_owner_customer_id).toBe(
      suite.sellerCustomerId,
    );
    const purchase = await openingPurchase('V-2');
    expect(purchase.acquisition_kind).toBe('OPENING_BALANCE');

    const shown = await request(suite.app.getHttpServer())
      .get(`/api/vehicle-purchases/${purchase.id}`)
      .set('Authorization', bearer())
      .expect(200);
    expect(shown.body.opening_import).toMatchObject({
      file_name: 'vehicle_stock_opening.csv',
    });
  });

  it('reports the car without a price as missing its cost basis (AUT-3620)', async () => {
    const report = async (query: string) =>
      (
        await request(suite.app.getHttpServer())
          .get(`/api/vehicle-stock/reports/stock-age?limit=100${query}`)
          .set('Authorization', bearer())
          .expect(200)
      ).body;
    const unpricedId = vehicleIds.get('V-3');
    // The imported transport cost alone is no cost basis.
    expect(Number((await stockVehicle('V-3')).stock_cost_basis)).toBe(500);

    const sorted = await report('&sort=cost_basis:asc');
    const rows: { id: string; cost_basis: string | null }[] = sorted.data;
    expect(rows.at(-1)).toMatchObject({ id: unpricedId, cost_basis: null });
    expect(rows.filter((row) => row.cost_basis === null)).toHaveLength(1);
    expect(sorted.summary.totals.missing_cost_count).toBe(1);

    const only = await report('&missing_cost=true');
    expect(only.data.map((row: { id: string }) => row.id)).toEqual([
      unpricedId,
    ]);
    expect(only.meta.total).toBe(1);
    expect(only.summary.totals).toMatchObject({
      missing_cost_count: 1,
      cost_basis: '500.00',
    });
  });

  it('refuses the sale without a price and takes the price once', async () => {
    const purchase = await openingPurchase('V-3');
    const refused = await sell('V-3', 25000);
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('VEHICLE_SALE_PURCHASE_PRICE_MISSING');

    const technician = await createMemberBearer(
      suite.basePrisma,
      suite.app.get(AuthService),
      { tenantId: suite.tenantId } as never,
      'TECH',
    );
    await request(suite.app.getHttpServer())
      .post(`/api/vehicle-purchases/${purchase.id}/opening-price`)
      .set('Authorization', technician)
      .send({ purchase_price: 20000 })
      .expect(403);
    await post(`/vehicle-purchases/${purchase.id}/opening-price`)
      .send({ purchase_price: 20000 })
      .expect(201);
    const second = await post(`/vehicle-purchases/${purchase.id}/opening-price`)
      .send({ purchase_price: 19000 })
      .expect(409);

    expect(second.body.code).toBe('VEHICLE_PURCHASE_PRICE_NOT_PENDING');
    expect(Number((await stockVehicle('V-3')).stock_cost_basis)).toBe(20500);
    const priced = await request(suite.app.getHttpServer())
      .get('/api/vehicle-stock/reports/stock-age?missing_cost=true')
      .set('Authorization', bearer())
      .expect(200);
    expect(priced.body.meta.total).toBe(0);
  });

  it('sells imported cars with the imported price, costs and tax basis', async () => {
    expect((await sell('V-1', 30000)).status).toBe(201);
    expect((await sell('V-2', 12000)).status).toBe(201);
    expect((await sell('V-4', 24000)).status).toBe(201);

    const vat = await saleFigures('V-1');
    expect(Number(vat.cost_basis_snapshot)).toBe(20000);
    expect(Number(vat.input_vat_snapshot)).toBe(4000);
    const margin = await saleFigures('V-2');
    expect(Number(margin.cost_basis_snapshot)).toBe(10500);
    expect(Number(margin.margin_vat_snapshot)).toBe(333.33);
    const demo = await saleFigures('V-4');
    expect(Number(demo.cost_basis_snapshot)).toBe(17000);
    const lines = await suite.prisma.invoiceItem.findMany({
      where: {
        tenant_id: suite.tenantId,
        description: { contains: vin('OPENV-4') },
      },
      select: { description: true },
    });
    expect(lines[0]?.description.startsWith('Volkswagen Golf')).toBe(true);
  });

  it('cancels one unsold car and counts its costs once after a new import', async () => {
    const first = await openingPurchase('V-3');

    await post(`/vehicle-purchases/${first.id}/reverse`)
      .send({ reason: 'Car is not on the lot' })
      .expect(201);

    expect((await stockVehicle('V-3')).stock_status).toBeNull();
    await importStock();
    await importCosts();
    expect((await openingPurchase('V-3')).id).not.toBe(first.id);
    expect(Number((await stockVehicle('V-3')).stock_cost_basis)).toBe(500);
  });

  it('cancels a car whose imported cost was cancelled before, and imports it again', async () => {
    const before = await openingPurchase('V-3');
    const cost = await suite.prisma.vehicleLedgerEntry.findFirstOrThrow({
      where: {
        tenant_id: suite.tenantId,
        vehicle_purchase_id: before.id,
        entry_type: 'ADJUSTMENT',
        reversal_of_id: null,
      },
    });
    await post(
      `/vehicle-stock/${vehicleIds.get('V-3')}/costs/${cost.id}/reverse`,
    ).expect(201);

    await post(`/vehicle-purchases/${before.id}/reverse`)
      .send({ reason: 'Wrong car' })
      .expect(201);
    await importStock();
    await importCosts();

    const again = await openingPurchase('V-3');
    expect(again.id).not.toBe(before.id);
    expect(Number((await stockVehicle('V-3')).stock_cost_basis)).toBe(500);
    const page = await request(suite.app.getHttpServer())
      .get(`/api/vehicle-purchases/${again.id}`)
      .set('Authorization', bearer())
      .expect(200);
    expect(page.body.opening_import.job_id).not.toBe(
      (
        await suite.prisma.importJob.findFirstOrThrow({
          where: {
            tenant_id: suite.tenantId,
            entity_type: ImportEntityType.VEHICLE_STOCK_OPENING,
          },
          orderBy: { createdAt: 'asc' },
        })
      ).id,
    );
  });

  it('cancels external cost booked in ACP together with its opening purchase', async () => {
    const purchase = await openingPurchase('V-3');
    const booked = await post(`/vehicle-stock/${vehicleIds.get('V-3')}/costs`)
      .send({ category: 'PAINT', amount: 200 })
      .expect(201);

    await post(`/vehicle-purchases/${purchase.id}/reverse`)
      .send({ reason: 'Wrong car' })
      .expect(201);

    const counter = await suite.prisma.vehicleLedgerEntry.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, reversal_of_id: booked.body.id },
    });
    // Without a purchase, like the booked row, so the export writes both: net 0.00.
    expect(Number(counter.amount)).toBe(-200);
    expect(counter.vehicle_purchase_id).toBeNull();
    await importStock();
    await importCosts();
    expect(Number((await stockVehicle('V-3')).stock_cost_basis)).toBe(500);
  });

  it('refuses to cancel a car with a workshop cost, and a hand-booked bonus', async () => {
    const purchase = await openingPurchase('V-3');
    // What completing a stock preparation order books on the vehicle.
    await suite.prisma.vehicleLedgerEntry.create({
      data: {
        tenant_id: suite.tenantId,
        vehicle_id: purchase.vehicle_id!,
        entry_type: 'WORKSHOP_COST',
        amount: 100,
        posting_date: new Date(),
      },
    });

    const refused = await post(`/vehicle-purchases/${purchase.id}/reverse`)
      .send({ reason: 'Car is not on the lot' })
      .expect(409);

    expect(refused.body.code).toBe('VEHICLE_PURCHASE_REVERSAL_WORKSHOP_COST');
    await post(`/vehicle-stock/${vehicleIds.get('V-3')}/costs`)
      .send({ category: 'BONUS', amount: -1 })
      .expect(400);
  });

  it('leaves the opening purchases and their costs out of the accounting export, but books the sales', async () => {
    const day = daysAgo(0);
    await closeFinancePeriod(suite.basePrisma, suite.tenantId, day);

    // An export stays within one fiscal year, and early in the year the cars were received in the last one.
    const startOfYear = `${day.slice(0, 4)}-01-01`;
    const ranges =
      received < startOfYear
        ? [
            [received, `${received.slice(0, 4)}-12-31`],
            [startOfYear, day],
          ]
        : [[received, day]];
    const rows: { id: string; kind: string }[] = [];
    for (const [dateFrom, dateTo] of ranges) {
      const readiness = await request(suite.app.getHttpServer())
        .get('/api/finance/accounting-export-readiness')
        .set('Authorization', bearer())
        .query({
          legalEntityId: suite.legalEntityId,
          dateFrom,
          dateTo,
          limit: 100,
        })
        .expect(200);
      rows.push(...readiness.body.data);
    }

    // AUT-4528: the three sale invoices, their cost of sale, and the cost rows booked or cancelled
    // in ACP above. Nothing for the opening purchases and costs: the opening balance holds them.
    expect(rows.map((row) => row.kind).sort()).toEqual([
      'INVOICE',
      'INVOICE',
      'INVOICE',
      'VEHICLE_COST_OF_SALE',
      'VEHICLE_COST_OF_SALE',
      'VEHICLE_COST_OF_SALE',
      'VEHICLE_PREPARATION_COST',
      'VEHICLE_PREPARATION_COST',
      'VEHICLE_PREPARATION_COST',
      'VEHICLE_PREPARATION_COST',
    ]);
  });
});
