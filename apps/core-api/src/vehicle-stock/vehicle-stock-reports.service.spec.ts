import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { VehicleStockReportsService } from './vehicle-stock-reports.service.js';

describe('VehicleStockReportsService', () => {
  let service: VehicleStockReportsService;
  const prisma = {
    vehicle: { findMany: jest.fn(), count: jest.fn(), aggregate: jest.fn() },
    vehicleSale: {
      findMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
    },
    invoice: { aggregate: jest.fn(), findMany: jest.fn() },
    site: { findMany: jest.fn() },
  };
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
  };
  const siteContext = { getSiteId: jest.fn().mockResolvedValue('site-1') };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.invoice.findMany.mockResolvedValue([]);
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
          posting_date: new Date('2026-01-01T00:00:00Z'),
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
    jest.useRealTimers();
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

  it('pages stock age in Prisma and aggregates aged stock by the current cycle snapshot', async () => {
    jest.useFakeTimers({
      now: new Date('2026-12-09T12:00:00Z'),
      doNotFake: [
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
      .mockResolvedValueOnce(2);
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
  const average = (values: string[]) =>
    values.length === 0
      ? null
      : new Prisma.Decimal(
          values
            .reduce((sum, v) => sum.add(v), new Prisma.Decimal(0))
            .div(values.length),
        );
  const sum = (values: string[]) =>
    values.length === 0
      ? null
      : values.reduce((acc, v) => acc.add(v), new Prisma.Decimal(0));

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
        _sum: { cost_basis_snapshot: sum(costs) },
        _avg: {
          cost_basis_snapshot: average(costs),
          days_to_sell_snapshot: average(days),
        },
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
      status: 'INVOICED',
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
      prisma.invoice.findMany.mock.calls[0][0].where.vehicle_sale.is,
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
    prisma.invoice.findMany.mockResolvedValue([
      {
        id: 'inv-new',
        total_net: new Prisma.Decimal('30000'),
        vehicle_sale: {
          cost_basis_snapshot: new Prisma.Decimal('27000'),
          inventory_role_snapshot: 'NEW',
        },
        credit_notes: [{ total_net: new Prisma.Decimal('1000') }],
      },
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

    it('sorts stock age by cost basis in Prisma within the tenant scope', async () => {
      ageCounts();
      prisma.vehicle.findMany.mockResolvedValue([]);

      await service.stockAge({ sort: 'cost_basis:desc', page: 2, limit: 10 });

      const args = prisma.vehicle.findMany.mock.calls[0][0];
      expect(args.where).toMatchObject({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
      });
      expect(args.orderBy).toEqual([
        { stock_cost_basis: { sort: 'desc', nulls: 'last' } },
        { id: 'asc' },
      ]);
      expect(args.skip).toBe(10);
      expect(args.take).toBe(10);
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
        expect(prisma.vehicle.findMany.mock.calls[0][0].where.OR).toEqual([
          { plate_normalized: { contains: plate } },
          { vin: contains(term) },
          ...(compact ? [{ vin: contains(compact) }] : []),
          { make: contains(term) },
          { model: contains(term) },
        ]);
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
      prisma.invoice.findMany.mockResolvedValue([]);
    prisma.site.findMany.mockResolvedValue([
      { id: 'site-1', legal_entity: { country_iso: 'AT' } },
    ]);
      prisma.vehicleSale.count.mockResolvedValue(3);
      prisma.vehicleSale.aggregate.mockResolvedValue({
        _sum: { cost_basis_snapshot: null },
        _avg: { cost_basis_snapshot: null, days_to_sell_snapshot: null },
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

    it('sorts by the margin after a partial credit note', async () => {
      marginAggregates();
      prisma.invoice.findMany.mockResolvedValue([
        {
          id: 'inv-a',
          total_net: new Prisma.Decimal('1000'),
          vehicle_sale: { cost_basis_snapshot: new Prisma.Decimal('900') },
          credit_notes: [{ total_net: new Prisma.Decimal('300') }],
        },
      ]);
      prisma.vehicleSale.findMany
        .mockResolvedValueOnce([
          {
            id: 'a',
            cost_basis_snapshot: new Prisma.Decimal('900'),
            invoice: { id: 'inv-a', total_net: new Prisma.Decimal('1000') },
          },
          {
            id: 'b',
            cost_basis_snapshot: new Prisma.Decimal('900'),
            invoice: { id: 'inv-b', total_net: new Prisma.Decimal('950') },
          },
        ])
        .mockResolvedValueOnce([]);

      await service.margin({
        from: '2026-10-01',
        to: '2026-10-31',
        sort: 'gross_margin_eur:asc',
      });

      // a: 1000 - 300 - 900 = -200 (weakest), b: 50
      expect(prisma.vehicleSale.findMany.mock.calls[1][0].where.id.in).toEqual([
        'a',
        'b',
      ]);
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

  describe('credit notes (AUT-1718)', () => {
    const net = (v: string) => new Prisma.Decimal(v);
    function mockSale(totalNet: string) {
      prisma.vehicleSale.findMany.mockResolvedValue([
        {
          id: 'sale-1',
          sale_number: 'VS-1',
          vehicle_id: 'vehicle-1',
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
        _sum: { cost_basis_snapshot: net('8000') },
        _avg: {
          cost_basis_snapshot: net('8000'),
          days_to_sell_snapshot: net('4'),
        },
      });
      const agg = {
        _count: { _all: 1 },
        _sum: { total_net: net(totalNet) },
      };
      prisma.invoice.aggregate.mockResolvedValue(agg);
    }

    it('reduces net proceeds and margin by a partial credit and keeps the sale', async () => {
      mockSale('10000');
      prisma.invoice.findMany.mockResolvedValue([
        {
          id: 'inv-1',
          total_net: net('10000'),
          vehicle_sale: {
            cost_basis_snapshot: net('8000'),
            inventory_role_snapshot: 'USED',
          },
          credit_notes: [{ total_net: net('500') }],
        },
      ]);

      const report = await service.margin({
        from: '2026-10-01',
        to: '2026-10-31',
      });

      expect(report.data).toHaveLength(1);
      expect(report.data[0].sale_price).toBe('9500.00');
      expect(report.data[0].gross_margin_eur).toBe('1500.00');
      expect(report.totals.gross_margin_total).toBe('1500.00');
      expect(report.totals.gross_margin_average).toBe('1500.00');
      expect(report.totals.by_inventory_role.USED.sale_price_total).toBe(
        '9500.00',
      );
      expect(report.totals.by_inventory_role.USED.sale_price_average).toBe(
        '9500.00',
      );
      const where =
        prisma.vehicleSale.findMany.mock.calls[0][0].where.invoice.is;
      expect(where).not.toHaveProperty('id');
      expect(prisma.invoice.findMany.mock.calls[0][0].where).toMatchObject({
        tenant_id: 'tenant-1',
        credit_notes: { some: { tenant_id: 'tenant-1', status: 'FINALIZED' } },
      });
    });

    it('removes a fully credited sale from the report', async () => {
      mockSale('10000');
      prisma.invoice.findMany.mockResolvedValue([
        {
          id: 'inv-1',
          total_net: net('10000'),
          vehicle_sale: {
            cost_basis_snapshot: net('8000'),
            inventory_role_snapshot: 'USED',
          },
          credit_notes: [
            { total_net: net('6000') },
            { total_net: net('4000') },
          ],
        },
      ]);

      await service.margin({ from: '2026-10-01', to: '2026-10-31' });

      expect(
        prisma.vehicleSale.findMany.mock.calls[0][0].where.invoice.is.id,
      ).toEqual({ notIn: ['inv-1'] });
      expect(prisma.invoice.aggregate.mock.calls[0][0].where.id).toEqual({
        notIn: ['inv-1'],
      });
    });
  });
});
