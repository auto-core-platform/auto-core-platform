import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { VehicleStockReportsService } from './vehicle-stock-reports.service.js';
import { missingCostWhere } from './vehicle-stock-reports.missing-cost.js';

describe('VehicleStockReportsService', () => {
  let service: VehicleStockReportsService;
  const prisma = {
    vehicle: { findMany: vi.fn(), count: vi.fn(), aggregate: vi.fn() },
    vehicleSale: {
      findMany: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
    },
    invoice: { aggregate: vi.fn() },
    creditNote: { findMany: vi.fn() },
    vehicleLedgerEntry: { findMany: vi.fn() },
    legalEntity: { findMany: vi.fn().mockResolvedValue([]) },
    site: { findMany: vi.fn() },
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
  };
  const siteContext = { getSiteId: vi.fn().mockResolvedValue('site-1') };

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.creditNote.findMany.mockResolvedValue([]);
    prisma.vehicleLedgerEntry.findMany.mockResolvedValue([]);
    prisma.site.findMany.mockResolvedValue([
      { id: 'site-1', legal_entity: { country_iso: 'AT' } },
    ]);
    service = new VehicleStockReportsService(
      prisma as unknown as PrismaService,
      tenantContext as unknown as TenantContextService,
      siteContext as unknown as SiteContextService,
    );
  });

  it('uses the listing price over the draft price and calculates the profit by tax scheme', async () => {
    const base = {
      make: 'VW',
      model: 'Golf',
      year: 2020,
      vin: null,
      plate: null,
      inventory_role: 'USED',
      stock_status: 'IN_STOCK',
      stock_received_at: new Date('2026-01-01T00:00:00Z'),
      location: null,
      site_id: 'site-1',
      ledger_entries: [
        {
          entry_type: 'PURCHASE',
          amount: new Prisma.Decimal('10000'),
          createdAt: new Date('2026-01-01T00:00:00Z'),
          reversal_of_id: null,
          vehicle_sale_id: null,
        },
      ],
    };
    prisma.vehicle.findMany.mockResolvedValue([
      {
        ...base,
        id: 'listing-std',
        tax_scheme: 'STANDARD',
        stock_cost_basis: new Prisma.Decimal('10000'),
        sales: [{ sale_price: new Prisma.Decimal('12000') }],
        purchases: [
          {
            listings: [
              {
                price_gross_eur: new Prisma.Decimal('24990'),
                vat_display: 'STANDARD',
              },
            ],
          },
        ],
      },
      {
        ...base,
        id: 'draft-margin',
        tax_scheme: 'MARGIN',
        stock_cost_basis: new Prisma.Decimal('10000'),
        sales: [{ sale_price: new Prisma.Decimal('12000') }],
        purchases: [],
      },
      {
        // Old cycle's listing is not returned: the current RECEIVED purchase has none.
        ...base,
        id: 'new-cycle-no-listing',
        tax_scheme: 'STANDARD',
        stock_cost_basis: new Prisma.Decimal('10000'),
        sales: [{ sale_price: new Prisma.Decimal('12000') }],
        purchases: [{ listings: [] }],
      },
      {
        ...base,
        id: 'no-price',
        tax_scheme: null,
        stock_cost_basis: new Prisma.Decimal('10000'),
        sales: [],
        purchases: [],
      },
    ]);
    prisma.vehicle.count.mockResolvedValue(0);
    prisma.vehicle.aggregate.mockResolvedValue({
      _count: { id: 0 },
      _sum: { stock_cost_basis: null },
    });

    const report = await service.stockAge({});

    expect(report.data[0]).toMatchObject({
      asking_price: '24990.00',
      asking_price_source: 'LISTING',
      calculated_profit: '10825.00',
    });
    expect(report.data[1]).toMatchObject({
      asking_price: '12000.00',
      asking_price_source: 'SALE_DRAFT',
      calculated_profit: '1666.67',
    });
    expect(report.data[2]).toMatchObject({
      asking_price: '12000.00',
      asking_price_source: 'SALE_DRAFT',
      calculated_profit: '0.00',
    });
    expect(report.data[3]).toMatchObject({
      asking_price: null,
      asking_price_source: null,
      calculated_profit: null,
    });
    expect(report.summary.page_calculated_profit_total).toBe('12491.67');
    const query = prisma.vehicle.findMany.mock.calls[0][0];
    expect(query.include.purchases).toMatchObject({
      where: { tenant_id: 'tenant-1', status: 'RECEIVED' },
      take: 1,
    });
    expect(query.include.purchases.select.listings.where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('filters the "Datum fehlt" bucket to vehicles without a stock-in date (AUT-1738)', async () => {
    prisma.vehicle.findMany.mockResolvedValue([]);
    prisma.vehicle.count.mockResolvedValue(0);
    prisma.vehicle.aggregate.mockResolvedValue({
      _count: { id: 0 },
      _sum: { stock_cost_basis: null },
    });

    await service.stockAge({ page: 1, limit: 10, bucket: 'missing_date' });

    expect(prisma.vehicle.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      stock_received_at: null,
    });
    expect(prisma.vehicle.count).toHaveBeenNthCalledWith(1, {
      where: prisma.vehicle.findMany.mock.calls[0][0].where,
    });
  });

  it('reports a missing cost basis as null, a recorded 0 as 0.00 and counts the missing ones', async () => {
    const row = {
      make: 'VW',
      model: 'Golf',
      year: 2020,
      vin: null,
      plate: null,
      inventory_role: 'USED',
      stock_status: 'IN_STOCK',
      stock_received_at: new Date(),
      location: null,
      site_id: 'site-1',
      tax_scheme: null,
      ledger_entries: [],
      sales: [],
      purchases: [],
    };
    prisma.vehicle.findMany.mockResolvedValue([
      { ...row, id: 'unrecorded', stock_cost_basis: null },
      { ...row, id: 'free', stock_cost_basis: new Prisma.Decimal(0) },
    ]);
    prisma.vehicle.count.mockResolvedValue(1);
    prisma.vehicle.aggregate.mockResolvedValue({
      _count: { id: 2 },
      _sum: { stock_cost_basis: new Prisma.Decimal(0) },
    });

    const report = await service.stockAge({});

    expect(report.data.map((item) => item.cost_basis)).toEqual([null, '0.00']);
    expect(report.summary.totals).toMatchObject({
      cost_basis: '0.00',
      missing_cost_count: 1,
    });
  });

  it('filters rows and totals to vehicles without a cost basis within the tenant', async () => {
    prisma.vehicle.findMany.mockResolvedValue([]);
    prisma.vehicle.count.mockResolvedValue(0);
    prisma.vehicle.aggregate.mockResolvedValue({
      _count: { id: 0 },
      _sum: { stock_cost_basis: null },
    });

    await service.stockAge({ missing_cost: 'true' });

    const expected = {
      tenant_id: 'tenant-1',
      AND: [{ tenant_id: 'tenant-1' }, missingCostWhere('tenant-1')],
    };
    expect(prisma.vehicle.findMany.mock.calls[0][0].where).toMatchObject(
      expected,
    );
    expect(prisma.vehicle.count.mock.calls[0][0].where).toMatchObject(expected);
  });

  it('treats an unpriced opening car as missing, whatever later costs added', async () => {
    const car = (id: string, kind: string, price: number, basis: number) => ({
      id,
      make: 'VW',
      model: 'Golf',
      year: 2020,
      inventory_role: 'USED',
      stock_status: 'IN_STOCK',
      stock_received_at: new Date(),
      location: null,
      site_id: 'site-1',
      tax_scheme: 'STANDARD',
      stock_cost_basis: new Prisma.Decimal(basis),
      ledger_entries: [],
      sales: [{ sale_price: new Prisma.Decimal('12000') }],
      purchases: [
        {
          acquisition_kind: kind,
          purchase_price: new Prisma.Decimal(price),
          listings: [],
        },
      ],
    });
    prisma.vehicle.findMany.mockResolvedValue([
      car('unpriced', 'OPENING_BALANCE', 0, 500),
      car('priced', 'OPENING_BALANCE', 9000, 9000),
    ]);
    prisma.vehicle.count.mockResolvedValue(1);
    prisma.vehicle.aggregate.mockResolvedValue({
      _count: { id: 2 },
      _sum: { stock_cost_basis: new Prisma.Decimal('9500') },
    });

    const report = await service.stockAge({ sort: 'cost_basis:asc' });

    expect(report.data.map((row) => [row.id, row.cost_basis])).toEqual([
      ['priced', '9000.00'],
      ['unpriced', null],
    ]);
    expect(report.data[1].calculated_profit).toBeNull();
    expect(report.summary.totals.cost_basis).toBe('9500.00');
  });

  it('pages stock age in Prisma and aggregates aged stock by the current cycle snapshot', async () => {
    vi.useFakeTimers({
      now: new Date('2026-12-09T12:00:00Z'),
      toNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
        'queueMicrotask',
        'performance',
        'hrtime',
      ],
    });
    const stockReceivedAt = new Date('2026-07-01T00:00:00Z');
    prisma.vehicle.findMany.mockResolvedValue([
      {
        id: 'vehicle-1',
        make: 'Audi',
        model: 'A4',
        year: 2020,
        vin: null,
        plate: null,
        inventory_role: 'USED',
        stock_status: 'IN_STOCK',
        stock_received_at: stockReceivedAt,
        stock_cost_basis: new Prisma.Decimal('10300'),
        location: { name: 'Halle 1' },
        sales: [],
        purchases: [],
      },
      {
        id: 'vehicle-2',
        make: 'VW',
        model: 'Golf',
        year: 2019,
        vin: null,
        plate: null,
        inventory_role: 'USED',
        stock_status: 'IN_STOCK',
        stock_received_at: null,
        stock_cost_basis: null,
        location: null,
        sales: [],
        purchases: [],
      },
    ]);
    prisma.vehicle.count
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(2)
      // The count of vehicles without a cost basis.
      .mockResolvedValueOnce(1);
    prisma.vehicle.aggregate.mockResolvedValue({
      _count: { id: 1 },
      _sum: { stock_cost_basis: new Prisma.Decimal('10300') },
    });

    const report = await service.stockAge({
      page: 2,
      limit: 10,
      bucket: 'over_90',
      inventory_role: 'USED',
      stock_status: 'IN_STOCK',
    });

    expect(report.data[0].cost_basis).toBe('10300.00');
    expect(report.data[1].days_in_stock).toBeNull();
    expect(report.data[1].missing_stock_in_date).toBe(true);
    expect(report.summary.over_90_count).toBe(1);
    expect(report.summary.over_90_cost_basis).toBe('10300.00');
    expect(report.summary.bucket_counts).toEqual({
      '0_30': 4,
      '31_60': 3,
      '61_90': 2,
      '91_180': 1,
      over_180: 5,
      missing_date: 2,
    });
    expect(report.summary.totals).toEqual({
      count: 1,
      cost_basis: '10300.00',
      missing_cost_count: 1,
      average_days_in_stock: 161,
      over_90_count: 1,
      over_90_cost_basis: '10300.00',
      over_90_share_percent: 100,
    });
    expect(prisma.vehicle.aggregate.mock.calls[1][0].where).toEqual(
      prisma.vehicle.findMany.mock.calls[0][0].where,
    );
    expect(report.meta).toMatchObject({ total: 2, page: 2, limit: 10 });
    const pageQuery = prisma.vehicle.findMany.mock.calls[0][0];
    expect(pageQuery).toMatchObject({ skip: 10, take: 10 });
    expect(pageQuery.where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      inventory_role: 'USED',
      stock_status: 'IN_STOCK',
    });
    expect(pageQuery.where.stock_received_at.lt).toBeInstanceOf(Date);
    expect(prisma.vehicle.count).toHaveBeenNthCalledWith(1, {
      where: pageQuery.where,
    });
    expect(
      prisma.vehicle.aggregate.mock.calls[0][0].where.stock_received_at.lt,
    ).toBeInstanceOf(Date);
    expect(prisma.vehicle.aggregate.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      inventory_role: 'USED',
      stock_status: 'IN_STOCK',
    });
  });

  it('returns empty totals with null average and share when no vehicle matches', async () => {
    prisma.vehicle.findMany.mockResolvedValue([]);
    prisma.vehicle.count.mockResolvedValue(0);
    prisma.vehicle.aggregate.mockResolvedValue({
      _count: { id: 0 },
      _sum: { stock_cost_basis: null },
    });

    const report = await service.stockAge({});

    expect(report.summary.totals).toEqual({
      count: 0,
      cost_basis: '0.00',
      missing_cost_count: 0,
      average_days_in_stock: null,
      over_90_count: 0,
      over_90_cost_basis: '0.00',
      over_90_share_percent: null,
    });
  });

  type SaleFixture = {
    role: 'USED' | 'NEW' | 'DEMO' | null;
    net: string;
    cost: string | null;
    days?: number;
    tax_mode?: string;
    company?: string;
  };
  const dec = (value: string | null) =>
    value === null ? null : new Prisma.Decimal(value);
  const sum = (values: string[]) =>
    values.length === 0
      ? null
      : values.reduce((acc, v) => acc.add(v), new Prisma.Decimal(0));

  /** A finalized credit note as the report query returns it; `earlier` are the invoice's older notes. */
  function creditNote(options: {
    id: string;
    net: string;
    invoiceNet: string;
    cost?: string | null;
    role?: 'USED' | 'NEW' | 'DEMO' | null;
    earlier?: string[];
    days?: number;
    date?: string;
  }) {
    const money = (value: string) => new Prisma.Decimal(value);
    return {
      id: options.id,
      credit_number: `CN-${options.id}`,
      date: new Date(options.date ?? '2026-10-20T00:00:00Z'),
      total_net: money(options.net),
      original_invoice: {
        id: `inv-${options.id}`,
        invoice_number: 'RE-2026-0001',
        total_net: money(options.invoiceNet),
        total_gross: money(options.invoiceNet),
        tax_mode: 'MARGIN_SCHEME',
        credit_notes: [
          ...(options.earlier ?? []).map((net, index) => ({
            id: `earlier-${index}`,
            total_net: money(net),
            total_gross: money(net),
          })),
          {
            id: options.id,
            total_net: money(options.net),
            total_gross: money(options.net),
          },
        ],
        vehicle_sale: {
          id: 'sale-0',
          sale_number: 'VS-0',
          vehicle_id: 'vehicle-0',
          site_id: 'site-1',
          seller_employee_id: null,
          seller_employee: null,
          inventory_role_snapshot:
            options.role === undefined ? 'USED' : options.role,
          cost_basis_snapshot: dec(
            options.cost === undefined ? '8000' : options.cost,
          ),
          days_to_sell_snapshot: options.days ?? null,
          vehicle: { id: 'vehicle-0', make: 'Audi', model: 'A4', year: 2020 },
          customer: {
            company_name: null,
            first_name: 'Max',
            last_name: 'Muster',
          },
        },
      },
    };
  }

  /** Answers every sale/invoice query from the fixtures, honouring the role-snapshot filter. */
  function mockSales(fixtures: SaleFixture[]) {
    const inScope = (where: {
      inventory_role_snapshot?: string | null;
      cost_basis_snapshot?: unknown;
    }) =>
      fixtures.filter(
        (f) =>
          (where.inventory_role_snapshot === undefined ||
            where.inventory_role_snapshot === f.role) &&
          (where.cost_basis_snapshot === undefined || f.cost !== null),
      );
    prisma.vehicleSale.findMany.mockResolvedValue(
      fixtures.map((f, index) => ({
        id: `sale-${index}`,
        sale_number: `VS-${index}`,
        vehicle_id: `vehicle-${index}`,
        inventory_role_snapshot: f.role,
        seller_employee_id: null,
        cost_basis_snapshot: dec(f.cost),
        days_to_sell_snapshot: f.days ?? null,
        invoice: {
          id: 'invoice-1',
          invoice_number: 'RE-2026-0001',
          date: new Date('2026-10-05T00:00:00Z'),
          total_net: dec(f.net),
          tax_mode: f.tax_mode ?? 'MARGIN_SCHEME',
        },
        customer: {
          company_name: f.company ?? null,
          first_name: 'Max',
          last_name: 'Muster',
        },
        vehicle: {
          id: `vehicle-${index}`,
          make: 'Audi',
          model: 'A4',
          year: 2020,
        },
      })),
    );
    prisma.vehicleSale.count.mockImplementation(({ where }) =>
      Promise.resolve(inScope(where).length),
    );
    prisma.vehicleSale.aggregate.mockImplementation(({ where }) => {
      const rows = inScope(where);
      const costs = rows.flatMap((f) => (f.cost ? [f.cost] : []));
      const days = rows.flatMap((f) =>
        f.days === undefined ? [] : [String(f.days)],
      );
      return Promise.resolve({
        _sum: {
          cost_basis_snapshot: sum(costs),
          days_to_sell_snapshot: sum(days)?.toNumber() ?? null,
        },
        _count: { days_to_sell_snapshot: days.length },
      });
    });
    prisma.invoice.aggregate.mockImplementation(({ where }) => {
      const rows = inScope(where.vehicle_sale.is);
      const nets = rows.map((f) => f.net);
      return Promise.resolve({
        _count: { _all: nets.length },
        _sum: { total_net: sum(nets) },
      });
    });
  }

  it('uses invoice net for margin and pages without requiring the vehicle current site', async () => {
    mockSales([{ role: 'USED', net: '11666.67', cost: '10000.00', days: 4 }]);

    const report = await service.margin({
      from: '2026-10-01',
      to: '2026-10-31',
      page: 2,
      limit: 10,
    });

    expect(report.data[0].invoice_id).toBe('invoice-1');
    expect(report.data[0].invoice_number).toBe('RE-2026-0001');
    expect(report.data[0].sale_price).toBe('11666.67');
    expect(report.data[0].gross_margin_eur).toBe('1666.67');
    expect(report.data[0].gross_margin_percent).toBe('14.29');
    expect(report.data[0].days_to_sell).toBe(4);
    expect(report.data[0].margin_taxed).toBe(true);
    expect(report.data[0].buyer_name).toBe('Max Muster');
    expect(report.totals.by_inventory_role.USED.gross_margin_average).toBe(
      '1666.67',
    );
    expect(report.totals.by_inventory_role.USED.sale_price_average).toBe(
      '11666.67',
    );
    expect(report.totals.gross_margin_known_count).toBe(1);
    expect(report.totals.gross_margin_unknown_count).toBe(0);
    expect(report.totals.sale_price_total).toBe('11666.67');
    expect(report.totals.gross_margin_percent_average).toBe('14.29');
    expect(report.totals.days_to_sell_average).toBe('4.00');

    const pageQuery = prisma.vehicleSale.findMany.mock.calls[0][0];
    expect(pageQuery).toMatchObject({ skip: 10, take: 10 });
    expect(pageQuery.orderBy).toEqual([
      { invoice: { date: 'desc' } },
      { createdAt: 'desc' },
      { id: 'asc' },
    ]);
    expect(pageQuery.where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      status: { in: ['INVOICED', 'REVERSED'] },
      vehicle: { tenant_id: 'tenant-1' },
    });
    expect(pageQuery.where.invoice.is).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      // AUT-1078: a vehicle sale paid in full by bank transfer is PAID and must stay in the report.
      status: { in: ['FINALIZED', 'PAID'] },
    });
    expect(pageQuery.where.invoice.is).not.toHaveProperty('credit_notes');
    expect(pageQuery.where.vehicle).not.toHaveProperty('site_id');
    // Every role bucket query keeps the tenant scope.
    for (const [{ where }] of prisma.vehicleSale.count.mock.calls) {
      expect(where).toMatchObject({ tenant_id: 'tenant-1' });
    }
  });

  it('filters rows, totals and credits by seller and groups totals per seller', async () => {
    mockSales([{ role: 'USED', net: '10000', cost: '8000', days: 10 }]);

    const report = await service.margin({
      from: '2026-10-01',
      to: '2026-10-31',
      sellerEmployeeId: 'employee-1',
    });

    const scoped = { tenant_id: 'tenant-1', seller_employee_id: 'employee-1' };
    expect(prisma.vehicleSale.findMany.mock.calls[0][0].where).toMatchObject(
      scoped,
    );
    for (const [{ where }] of prisma.vehicleSale.count.mock.calls) {
      expect(where).toMatchObject({ seller_employee_id: 'employee-1' });
    }
    expect(
      prisma.creditNote.findMany.mock.calls[0][0].where.original_invoice.is
        .vehicle_sale.is,
    ).toMatchObject({ seller_employee_id: 'employee-1' });
    expect(report.totals.by_seller).toEqual([
      {
        seller_employee_id: null,
        seller_name: null,
        count: 1,
        gross_margin_known_count: 1,
        gross_margin_total: '2000.00',
        sale_price_total: '10000.00',
      },
    ]);
    expect(report.data[0]).toMatchObject({
      seller_employee_id: null,
      seller_name: null,
    });
  });

  it('reports the role snapshot per row and sums totals per role for USED, NEW, DEMO and unknown sales', async () => {
    mockSales([
      { role: 'USED', net: '10000', cost: '8000', days: 10 },
      { role: 'NEW', net: '30000', cost: '27000', days: 20 },
      { role: 'DEMO', net: '20000', cost: '17000', days: 30 },
      { role: null, net: '5000', cost: null },
    ]);

    const report = await service.margin({
      from: '2026-10-01',
      to: '2026-10-31',
    });

    expect(report.data.map((row) => row.inventory_role)).toEqual([
      'USED',
      'NEW',
      'DEMO',
      null,
    ]);
    const byRole = report.totals.by_inventory_role;
    expect(byRole.USED).toMatchObject({
      count: 1,
      gross_margin_total: '2000.00',
      sale_price_total: '10000.00',
    });
    expect(byRole.NEW).toMatchObject({
      count: 1,
      gross_margin_total: '3000.00',
      sale_price_total: '30000.00',
      days_to_sell_average: '20.00',
    });
    expect(byRole.DEMO).toMatchObject({
      count: 1,
      gross_margin_total: '3000.00',
      sale_price_total: '20000.00',
    });
    expect(byRole.UNKNOWN).toMatchObject({
      count: 1,
      gross_margin_known_count: 0,
      gross_margin_unknown_count: 1,
      sale_price_total: '5000.00',
    });
    expect(report.totals.count).toBe(4);
    expect(report.totals.gross_margin_total).toBe('8000.00');
  });

  it('nets a partial credit only in the role bucket of the credited sale', async () => {
    mockSales([
      { role: 'USED', net: '10000', cost: '8000' },
      { role: 'NEW', net: '30000', cost: '27000' },
    ]);
    prisma.creditNote.findMany.mockResolvedValueOnce([
      creditNote({
        id: 'new',
        net: '1000',
        invoiceNet: '30000',
        cost: '27000',
        role: 'NEW',
      }),
    ]);

    const report = await service.margin({
      from: '2026-10-01',
      to: '2026-10-31',
    });

    const byRole = report.totals.by_inventory_role;
    expect(byRole.NEW.sale_price_total).toBe('29000.00');
    expect(byRole.NEW.gross_margin_total).toBe('2000.00');
    expect(byRole.USED.sale_price_total).toBe('10000.00');
    expect(byRole.USED.gross_margin_total).toBe('2000.00');
    expect(report.totals.gross_margin_total).toBe('4000.00');
  });

  it('reports standard-tax invoices as not margin taxed and preserves missing margin values', async () => {
    mockSales([
      {
        role: null,
        net: '10000',
        cost: null,
        tax_mode: 'STANDARD',
        company: ' Autohaus Beta GmbH ',
      },
    ]);

    const report = await service.margin({
      from: '2026-10-01',
      to: '2026-10-31',
    });

    expect(report.data[0].margin_taxed).toBe(false);
    expect(report.data[0].buyer_name).toBe('Autohaus Beta GmbH');
    expect(report.data[0].gross_margin_eur).toBeNull();
    expect(report.data[0].days_to_sell).toBeNull();
    expect(report.totals.gross_margin_total).toBe('0.00');
    expect(report.totals.gross_margin_known_count).toBe(0);
    expect(report.totals.gross_margin_unknown_count).toBe(1);
  });

  it('rejects impossible calendar dates instead of normalizing the report period', async () => {
    await expect(
      service.margin({ from: '2026-02-31', to: '2026-04-01' }),
    ).rejects.toThrow('from and to must be valid ISO dates with from <= to');
    expect(prisma.vehicleSale.findMany).not.toHaveBeenCalled();
  });

  it('rejects a page that would overflow the Prisma skip offset', async () => {
    await expect(
      service.margin({
        from: '2026-10-01',
        to: '2026-10-31',
        page: Number.MAX_VALUE,
      }),
    ).rejects.toThrow('page is too large for a safe report offset');
    expect(prisma.vehicleSale.findMany).not.toHaveBeenCalled();
  });

  describe('sorting and search (AUT-1726)', () => {
    const ageCounts = () => {
      prisma.vehicle.count.mockResolvedValue(0);
      prisma.vehicle.aggregate.mockResolvedValue({
        _count: { id: 0 },
        _sum: { stock_cost_basis: null },
      });
    };
    const vehicleRow = (id: string, draftPrice?: string) => ({
      id,
      make: 'Volvo',
      model: 'V60',
      year: 2021,
      vin: null,
      plate: null,
      inventory_role: 'USED',
      stock_status: 'IN_STOCK',
      stock_received_at: null,
      stock_cost_basis: null,
      location: null,
      sales: draftPrice ? [{ sale_price: new Prisma.Decimal(draftPrice) }] : [],
      purchases: [],
    });

    it('pages stock age by known cost basis within the tenant scope', async () => {
      ageCounts();
      const candidate = (id: string, basis: number | null) => ({
        id,
        stock_cost_basis: basis === null ? null : new Prisma.Decimal(basis),
        purchases: [],
      });
      prisma.vehicle.findMany
        .mockResolvedValueOnce([
          candidate('none', null),
          candidate('low', 100),
          candidate('high', 900),
        ])
        .mockResolvedValue([]);

      await service.stockAge({ sort: 'cost_basis:desc', page: 2, limit: 1 });

      const [ids, page] = prisma.vehicle.findMany.mock.calls;
      expect(ids[0].where).toMatchObject({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
      });
      expect(page[0].where.AND[1]).toEqual({ id: { in: ['low'] } });
    });

    it.each([
      ['days_in_stock:desc', 'asc'],
      ['days_in_stock:asc', 'desc'],
    ])('maps %s onto the stock-in date', async (sort, direction) => {
      ageCounts();
      prisma.vehicle.findMany.mockResolvedValue([]);

      await service.stockAge({ sort });

      expect(prisma.vehicle.findMany.mock.calls[0][0].orderBy[0]).toEqual({
        stock_received_at: { sort: direction, nulls: 'last' },
      });
    });

    it('keeps the oldest-first order without a sort', async () => {
      ageCounts();
      prisma.vehicle.findMany.mockResolvedValue([]);

      await service.stockAge({});

      expect(prisma.vehicle.findMany.mock.calls[0][0].orderBy).toEqual([
        { stock_received_at: { sort: 'asc', nulls: 'last' } },
        { id: 'asc' },
      ]);
    });

    it('sorts by asking price across all pages with vehicles without a draft last', async () => {
      ageCounts();
      prisma.vehicle.findMany
        .mockResolvedValueOnce([
          // a: the listing of the current cycle wins over its draft (100), so 250 sorts between c and d.
          {
            id: 'a',
            sales: [{ sale_price: new Prisma.Decimal('100') }],
            purchases: [
              { listings: [{ price_gross_eur: new Prisma.Decimal('250') }] },
            ],
          },
          { id: 'b', sales: [], purchases: [] },
          {
            id: 'c',
            sales: [{ sale_price: new Prisma.Decimal('300') }],
            purchases: [],
          },
          {
            id: 'd',
            sales: [{ sale_price: new Prisma.Decimal('200') }],
            purchases: [],
          },
        ])
        .mockResolvedValueOnce([
          vehicleRow('d', '200'),
          vehicleRow('a', '100'),
          vehicleRow('c', '300'),
        ]);

      const report = await service.stockAge({
        sort: 'asking_price:desc',
        page: 1,
        limit: 3,
      });

      expect(report.data.map((row) => row.id)).toEqual(['c', 'a', 'd']);
      const pageQuery = prisma.vehicle.findMany.mock.calls[1][0];
      expect(pageQuery.where.AND[1]).toEqual({
        id: { in: ['c', 'a', 'd'] },
      });
      expect(pageQuery.skip).toBeUndefined();
      expect(prisma.vehicle.findMany.mock.calls[0][0].where.tenant_id).toBe(
        'tenant-1',
      );
    });

    it.each([
      [' w-123 ', 'W123', 'w-123', 'w123'],
      ['w 123-ab', 'W123AB', 'w 123-ab', 'w123ab'],
      ['VW', 'VW', 'VW', undefined],
    ])(
      'searches plate (normalized), VIN, make and model for %j',
      async (q, plate, term, compact) => {
        ageCounts();
        prisma.vehicle.findMany.mockResolvedValue([]);

        await service.stockAge({ q });

        const contains = (value: string) => ({
          contains: value,
          mode: 'insensitive',
        });
        // The first read collects the stored names for the accent comparison (AUT-3591).
        const [[values], [report]] = prisma.vehicle.findMany.mock.calls;
        expect(values.where.tenant_id).toBe('tenant-1');
        expect(report.where.OR.slice(0, compact ? 3 : 2)).toEqual([
          { vin: contains(term) },
          ...(compact ? [{ vin: contains(compact) }] : []),
          { plate_normalized: { contains: plate } },
        ]);
        expect(report.where.OR.at(-1).AND[0].OR).toEqual(
          expect.arrayContaining([
            { make: contains(term.split(' ')[0]) },
            { model: contains(term.split(' ')[0]) },
          ]),
        );
      },
    );

    const marginSale = (id: string, net: string, cost: string | null) => ({
      id,
      sale_number: `S-${id}`,
      vehicle_id: `v-${id}`,
      cost_basis_snapshot: cost === null ? null : new Prisma.Decimal(cost),
      days_to_sell_snapshot: 10,
      invoice: {
        date: new Date('2026-10-05T00:00:00Z'),
        total_net: new Prisma.Decimal(net),
        tax_mode: 'STANDARD',
      },
      vehicle: { id: `v-${id}`, make: 'VW', model: 'Golf', year: 2020 },
      customer: { company_name: null, first_name: 'Max', last_name: 'Muster' },
    });

    const marginAggregates = () => {
      prisma.creditNote.findMany.mockResolvedValue([]);
      prisma.vehicleSale.count.mockResolvedValue(3);
      prisma.vehicleSale.aggregate.mockResolvedValue({
        _sum: { cost_basis_snapshot: null, days_to_sell_snapshot: null },
        _count: { days_to_sell_snapshot: 0 },
      });
      prisma.invoice.aggregate.mockResolvedValue({
        _sum: { total_net: null },
        _avg: { total_net: null },
      });
    };

    it('sorts the margin report by gross margin with the weakest margin first', async () => {
      marginAggregates();
      prisma.vehicleSale.findMany
        .mockResolvedValueOnce([
          {
            id: 'a',
            cost_basis_snapshot: new Prisma.Decimal('900'),
            invoice: { total_net: new Prisma.Decimal('1000') },
          },
          {
            id: 'b',
            cost_basis_snapshot: new Prisma.Decimal('1100'),
            invoice: { total_net: new Prisma.Decimal('1000') },
          },
          {
            id: 'c',
            cost_basis_snapshot: null,
            invoice: { total_net: new Prisma.Decimal('500') },
          },
        ])
        .mockResolvedValueOnce([
          marginSale('a', '1000', '900'),
          marginSale('b', '1000', '1100'),
        ]);

      const report = await service.margin({
        from: '2026-10-01',
        to: '2026-10-31',
        sort: 'gross_margin_eur:asc',
        limit: 2,
      });

      expect(report.data.map((row) => row.id)).toEqual(['b', 'a']);
      const first = prisma.vehicleSale.findMany.mock.calls[0][0];
      expect(first.where).toMatchObject({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
      });
    });

    it('orders credit minus rows together with the sales by gross margin', async () => {
      marginAggregates();
      prisma.creditNote.findMany.mockResolvedValueOnce([
        creditNote({ id: 'note', net: '300', invoiceNet: '1000', cost: '900' }),
      ]);
      prisma.vehicleSale.findMany
        .mockResolvedValueOnce([
          {
            id: 'a',
            cost_basis_snapshot: new Prisma.Decimal('900'),
            invoice: { total_net: new Prisma.Decimal('1000') },
          },
          {
            id: 'b',
            cost_basis_snapshot: null,
            invoice: { total_net: new Prisma.Decimal('950') },
          },
        ])
        .mockResolvedValueOnce([marginSale('a', '1000', '900')]);

      const report = await service.margin({
        from: '2026-10-01',
        to: '2026-10-31',
        sort: 'gross_margin_eur:asc',
        limit: 2,
      });

      // note: -300 (weakest), a: 100, b: unknown (page 2)
      expect(report.data.map((row) => row.credit_note_id)).toEqual([
        'note',
        null,
      ]);
      expect(report.meta).toMatchObject({ total: 4, pageCount: 2 });
    });

    it('sorts the margin report by margin percent', async () => {
      marginAggregates();
      prisma.vehicleSale.findMany
        .mockResolvedValueOnce([
          {
            id: 'a',
            cost_basis_snapshot: new Prisma.Decimal('900'),
            invoice: { total_net: new Prisma.Decimal('1000') },
          },
          {
            id: 'b',
            cost_basis_snapshot: new Prisma.Decimal('100'),
            invoice: { total_net: new Prisma.Decimal('200') },
          },
        ])
        .mockResolvedValueOnce([
          marginSale('a', '1000', '900'),
          marginSale('b', '200', '100'),
        ]);

      const report = await service.margin({
        from: '2026-10-01',
        to: '2026-10-31',
        sort: 'gross_margin_percent:desc',
      });

      expect(report.data.map((row) => row.id)).toEqual(['b', 'a']);
    });

    it('sorts the margin report by invoice date in Prisma', async () => {
      marginAggregates();
      prisma.vehicleSale.findMany.mockResolvedValue([]);

      await service.margin({
        from: '2026-10-01',
        to: '2026-10-31',
        sort: 'invoice_date:asc',
        page: 2,
        limit: 5,
      });

      const args = prisma.vehicleSale.findMany.mock.calls[0][0];
      expect(args.orderBy[0]).toEqual({ invoice: { date: 'asc' } });
      expect(args.skip).toBe(5);
    });
  });

  describe('credit notes (AUT-1718, AUT-3607)', () => {
    const net = (v: string) => new Prisma.Decimal(v);
    function mockSale(totalNet: string) {
      prisma.vehicleSale.findMany.mockResolvedValue([
        {
          id: 'sale-1',
          sale_number: 'VS-1',
          vehicle_id: 'vehicle-1',
          seller_employee_id: null,
          cost_basis_snapshot: net('8000'),
          days_to_sell_snapshot: 4,
          invoice: {
            id: 'inv-1',
            date: new Date('2026-10-05T00:00:00Z'),
            total_net: net(totalNet),
            tax_mode: 'STANDARD',
          },
          vehicle: { id: 'vehicle-1', make: 'VW', model: 'Golf', year: 2022 },
          customer: {
            company_name: null,
            first_name: 'Max',
            last_name: 'Muster',
          },
        },
      ]);
      prisma.vehicleSale.count.mockResolvedValue(1);
      prisma.vehicleSale.aggregate.mockResolvedValue({
        _sum: {
          cost_basis_snapshot: net('8000'),
          days_to_sell_snapshot: 4,
        },
        _count: { days_to_sell_snapshot: 1 },
      });
      const agg = {
        _count: { _all: 1 },
        _sum: { total_net: net(totalNet) },
      };
      prisma.invoice.aggregate.mockResolvedValue(agg);
    }

    const period = { from: '2026-10-01', to: '2026-10-31' };

    it('shows a partial credit as a minus row and keeps the sale row unchanged', async () => {
      mockSale('10000');
      prisma.creditNote.findMany.mockResolvedValueOnce([
        creditNote({ id: 'n1', net: '500', invoiceNet: '10000' }),
      ]);

      const report = await service.margin(period);

      expect(report.data).toHaveLength(2);
      expect(report.data[0]).toMatchObject({
        id: 'sale-0',
        credit_note_id: 'n1',
        credit_note_number: 'CN-n1',
        sale_price: '-500.00',
        cost_basis_snapshot: '0.00',
        gross_margin_eur: '-500.00',
        gross_margin_percent: null,
      });
      expect(report.data[1]).toMatchObject({
        credit_note_id: null,
        sale_price: '10000.00',
        gross_margin_eur: '2000.00',
      });
      expect(report.totals).toMatchObject({
        count: 1,
        sale_price_total: '9500.00',
        gross_margin_total: '1500.00',
        gross_margin_average: '1500.00',
      });
      expect(report.totals.by_inventory_role.USED).toMatchObject({
        sale_price_total: '9500.00',
        sale_price_average: '9500.00',
      });
      expect(report.totals.by_seller[0]).toMatchObject({
        count: 1,
        gross_margin_total: '1500.00',
        sale_price_total: '9500.00',
      });
    });

    it('cancels out a sale and its full credit of the same period in every total', async () => {
      mockSale('10000');
      prisma.creditNote.findMany.mockResolvedValueOnce([
        creditNote({
          id: 'n2',
          net: '4000',
          earlier: ['6000'],
          invoiceNet: '10000',
          days: 4,
        }),
        // The earlier note of the same invoice, also dated in the period.
        {
          ...creditNote({ id: 'n1', net: '6000', invoiceNet: '10000' }),
          id: 'earlier-0',
        },
      ]);

      const report = await service.margin(period);

      expect(report.data).toHaveLength(3);
      expect(report.meta.total).toBe(3);
      const zero = {
        count: 0,
        gross_margin_known_count: 0,
        gross_margin_total: '0.00',
        sale_price_total: '0.00',
      };
      expect(report.totals).toMatchObject({
        ...zero,
        cost_basis_total: '0.00',
        sale_price_average: null,
        cost_basis_average: null,
        gross_margin_average: null,
        gross_margin_percent_average: null,
        days_to_sell_average: null,
      });
      expect(report.totals.by_inventory_role.USED).toMatchObject(zero);
      expect(report.totals.by_seller[0]).toMatchObject(zero);
    });

    it('shows a credit of an earlier period as the only, negative, entry', async () => {
      prisma.vehicleSale.findMany.mockResolvedValue([]);
      prisma.vehicleSale.count.mockResolvedValue(0);
      prisma.vehicleSale.aggregate.mockResolvedValue({
        _sum: { cost_basis_snapshot: null, days_to_sell_snapshot: null },
        _count: { days_to_sell_snapshot: 0 },
      });
      prisma.invoice.aggregate.mockResolvedValue({
        _count: { _all: 0 },
        _sum: { total_net: null },
      });
      prisma.creditNote.findMany.mockResolvedValueOnce([
        creditNote({ id: 'n1', net: '10000', invoiceNet: '10000', days: 4 }),
      ]);

      const report = await service.margin(period);

      expect(report.data).toEqual([
        expect.objectContaining({
          credit_note_id: 'n1',
          invoice_date: '2026-10-20T00:00:00.000Z',
          sale_price: '-10000.00',
          cost_basis_snapshot: '-8000.00',
          gross_margin_eur: '-2000.00',
        }),
      ]);
      expect(report.totals).toMatchObject({
        count: -1,
        sale_price_total: '-10000.00',
        gross_margin_total: '-2000.00',
        gross_margin_percent_average: null,
      });
    });

    it('takes back exactly the invoice net on a margin-scheme credit note', async () => {
      mockSale('11666.67');
      // Margin-scheme credit notes carry the gross amount as their net.
      const note = creditNote({
        id: 'n1',
        net: '12000',
        invoiceNet: '11666.67',
      });
      note.original_invoice.total_gross = net('12000');
      prisma.creditNote.findMany.mockResolvedValueOnce([note]);

      const report = await service.margin(period);

      expect(report.data[0].sale_price).toBe('-11666.67');
      expect(report.totals.sale_price_total).toBe('0.00');
    });

    it('selects credit notes by their own date within tenant and site', async () => {
      mockSale('10000');

      await service.margin(period);

      const scope = { tenant_id: 'tenant-1', site_id: 'site-1' };
      expect(prisma.creditNote.findMany.mock.calls[0][0].where).toMatchObject({
        ...scope,
        status: { in: ['FINALIZED', 'REVERSED'] },
        date: {
          gte: new Date('2026-10-01T00:00:00.000Z'),
          lte: new Date('2026-10-31T23:59:59.999Z'),
        },
        original_invoice: {
          is: {
            ...scope,
            vehicle_sale: {
              is: { ...scope, status: { in: ['INVOICED', 'REVERSED'] } },
            },
          },
        },
      });
      // The invoice period never removes a sale because of a credit.
      expect(
        prisma.vehicleSale.findMany.mock.calls[0][0].where.invoice.is,
      ).not.toHaveProperty('id');
    });
  });
});
