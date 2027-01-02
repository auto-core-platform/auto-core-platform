import { describe, expect, it } from 'vitest';
import { CustomerType, ImportRowAction, Prisma } from '@prisma/client';
import {
  planOpeningRow,
  type OpeningPlanContext,
  type OpeningVehicle,
} from './vehicle-stock-opening.logic.js';
import {
  addOpeningCostTotals,
  addOpeningTotals,
} from './vehicle-stock-opening.totals.js';
import {
  planOpeningCostRow,
  type CostPlanContext,
  type CostTarget,
} from './vehicle-stock-opening-cost.logic.js';
import type { ImportJobTotals } from './import.types.js';

const identity = (record: Record<string, string>) =>
  Object.fromEntries(Object.keys(record).map((key) => [key, key]));

const base = {
  external_id: 'B-1',
  vehicle_external_id: 'V-1',
  site_code: 'MAIN',
  location_code: '',
  inventory_role: 'USED',
  tax_basis: 'PRIVATE_SELLER',
  received_on: '2026-09-16',
  purchase_price: '10000,00',
  seller_vendor_external_id: '',
  seller_customer_external_id: 'C-1',
  seller_invoice_number: '',
};

function vehicle(patch: Partial<OpeningVehicle> = {}): OpeningVehicle {
  return {
    id: 'veh-1',
    make: 'VW',
    model: 'Golf',
    year: 2019,
    vin: 'WVWZZZ1KZAW000001',
    inStock: false,
    soldBefore: false,
    fleet: false,
    ...patch,
  };
}

function context(
  patch: Partial<OpeningPlanContext> = {},
  countryIso = 'AT',
): OpeningPlanContext {
  return {
    cutoverDate: '2026-12-25',
    vehicleByExternalId: new Map([['V-1', vehicle()]]),
    siteByCode: new Map([
      [
        'MAIN',
        {
          id: 'site-1',
          countryIso,
          vatRate: new Prisma.Decimal(countryIso === 'DE' ? 19 : 20),
          defaultLotId: 'lot-1',
          lotIdByCode: new Map([['A1', 'lot-a1']]),
        },
      ],
    ]),
    vendorByExternalId: new Map([['L-1', { id: 'ven-1', customerType: null }]]),
    customerByExternalId: new Map([
      ['C-1', { id: 'cus-1', customerType: CustomerType.PRIVATE }],
    ]),
    importedExternalIds: new Set(),
    cancelledByExternalId: new Map(),
    externalIdSeenInFile: new Map(),
    vehicleSeenInFile: new Map(),
    ...patch,
  };
}

function plan(patch: Partial<typeof base> = {}, ctx = context()) {
  const record = { ...base, ...patch };
  return planOpeningRow(1, record, identity(record), ctx);
}

const codes = (result: ReturnType<typeof plan>) => ({
  errors: result.errors.map((entry) => entry.code),
  warnings: result.warnings.map((entry) => entry.code),
});

describe('planOpeningRow', () => {
  it('plans a stock car with its net value and default lot', () => {
    const result = plan();

    expect(result.action).toBe(ImportRowAction.CREATE);
    expect(result.normalized).toMatchObject({
      location_id: 'lot-1',
      purchase_price: '10000.00',
      net_value: '10000.00',
      seller_type: 'CUSTOMER',
      customer_id: 'cus-1',
      vin: 'WVWZZZ1KZAW000001',
    });
    expect(codes(result)).toEqual({ errors: [], warnings: [] });
  });

  it('takes the deductible VAT out of the net value of a VAT invoice', () => {
    const result = plan({
      tax_basis: 'vat_shown',
      purchase_price: '24000',
      seller_customer_external_id: '',
      seller_vendor_external_id: 'L-1',
      seller_invoice_number: 'RE-1',
      location_code: 'a1',
    });

    expect(result.normalized).toMatchObject({
      net_value: '20000.00',
      location_id: 'lot-a1',
    });
  });

  it('refuses a row without tax basis', () => {
    expect(codes(plan({ tax_basis: '' })).errors).toEqual([
      'IMPORT_VALUE_REQUIRED',
    ]);
  });

  it('warns instead of refusing a price of 0', () => {
    const result = plan({ purchase_price: '0' });

    expect(result.action).toBe(ImportRowAction.CREATE);
    expect(codes(result).warnings).toEqual(['IMPORT_VEHICLE_STOCK_NO_PRICE']);
  });

  it('accepts an unknown model year and says so', () => {
    const ctx = context({
      vehicleByExternalId: new Map([['V-1', vehicle({ year: 0 })]]),
    });

    expect(codes(plan({}, ctx)).warnings).toEqual([
      'IMPORT_VEHICLE_STOCK_YEAR_UNKNOWN',
    ]);
  });

  it('warns about a car without seller and keeps the seller type of the tax basis', () => {
    const result = plan({ seller_customer_external_id: '' });

    expect(codes(result).warnings).toEqual([
      'IMPORT_VEHICLE_STOCK_SELLER_UNKNOWN',
    ]);
    expect(result.normalized).toMatchObject({
      seller_type: 'CUSTOMER',
      customer_id: null,
    });
  });

  it('warns about a new car from a private person and about German 16 % VAT', () => {
    expect(codes(plan({ inventory_role: 'NEW' })).warnings).toEqual([
      'IMPORT_VEHICLE_STOCK_NEW_FROM_PRIVATE',
    ]);
    const german = plan(
      {
        tax_basis: 'VAT_SHOWN',
        received_on: '2020-08-01',
        seller_customer_external_id: '',
        seller_vendor_external_id: 'L-1',
        seller_invoice_number: 'RE-1',
      },
      context({}, 'DE'),
    );
    expect(codes(german).warnings).toEqual([
      'IMPORT_VEHICLE_STOCK_OTHER_VAT_RATE',
    ]);
  });

  it.each([
    [{ inStock: true }, 'IMPORT_VEHICLE_STOCK_ALREADY_IN_STOCK'],
    [{ soldBefore: true }, 'IMPORT_VEHICLE_STOCK_SOLD_BEFORE'],
    [{ fleet: true }, 'IMPORT_VEHICLE_STOCK_FLEET_CAR'],
  ])('refuses a vehicle that is %o', (patch, code) => {
    const ctx = context({
      vehicleByExternalId: new Map([['V-1', vehicle(patch)]]),
    });

    expect(codes(plan({}, ctx)).errors).toContain(code);
  });

  it.each([
    [{ inventory_role: 'OWN_RENTAL' }, 'IMPORT_VEHICLE_STOCK_FLEET_CAR'],
    [{ received_on: '2026-12-26' }, 'IMPORT_VEHICLE_STOCK_DATE_AFTER_CUTOVER'],
    [{ location_code: 'Z9' }, 'IMPORT_VEHICLE_STOCK_NO_LOT'],
    [{ site_code: 'NOPE' }, 'IMPORT_UNKNOWN_SITE'],
    [{ vehicle_external_id: 'V-9' }, 'IMPORT_VEHICLE_STOCK_UNKNOWN_VEHICLE'],
    [
      { seller_customer_external_id: 'C-9' },
      'IMPORT_VEHICLE_STOCK_UNKNOWN_SELLER',
    ],
  ])('refuses %o with %s', (patch, code) => {
    expect(codes(plan(patch)).errors).toContain(code);
  });

  it('refuses the same vehicle on a second row', () => {
    const ctx = context();
    plan({}, ctx);

    expect(codes(plan({ external_id: 'B-2' }, ctx)).errors).toContain(
      'IMPORT_VEHICLE_STOCK_DUPLICATE_VEHICLE',
    );
  });

  it('names the cancelled purchase that a new import replaces', () => {
    const ctx = context({
      cancelledByExternalId: new Map([['B-1', 'pur-old']]),
    });

    expect(plan({}, ctx).normalized).toMatchObject({
      replaces_entity_id: 'pur-old',
    });
  });

  it('skips a car that an earlier import already created', () => {
    const ctx = context({ importedExternalIds: new Set(['B-1']) });

    expect(plan({}, ctx).action).toBe(ImportRowAction.SKIP);
  });
});

function target(patch: Partial<CostTarget> = {}): CostTarget {
  return {
    purchaseId: 'pur-1',
    vehicleId: 'veh-1',
    siteId: 'site-1',
    siteCode: 'MAIN',
    inventoryRole: 'USED',
    taxBasis: 'PRIVATE_SELLER',
    receivedOn: '2026-09-16',
    purchasePrice: new Prisma.Decimal(1000),
    vatRate: new Prisma.Decimal(20),
    bookedCosts: new Prisma.Decimal(0),
    open: true,
    ...patch,
  };
}

const costRow = {
  external_id: 'K-1',
  opening_external_id: 'B-1',
  posting_date: '2026-10-01',
  amount: '500,00',
  cost_category: 'PAINT',
  notes: '',
};

function costContext(patch: Partial<CostTarget> = {}): CostPlanContext {
  return {
    cutoverDate: '2026-12-25',
    targetByOpeningId: new Map([['B-1', target(patch)]]),
    importedExternalIds: new Set(),
    cancelledByExternalId: new Map(),
    externalIdSeenInFile: new Map(),
    plannedCosts: new Map(),
  };
}

function planCost(patch: Partial<typeof costRow> = {}, ctx = costContext()) {
  const record = { ...costRow, ...patch };
  return planOpeningCostRow(1, record, identity(record), ctx);
}

describe('planOpeningCostRow', () => {
  it('takes a negative depreciation and a bonus', () => {
    const result = planCost({ amount: '-300', cost_category: 'depreciation' });

    expect(result.action).toBe(ImportRowAction.CREATE);
    expect(result.normalized).toMatchObject({
      amount: '-300.00',
      category: 'DEPRECIATION',
      net_value_before: '1000.00',
    });
  });

  it('refuses costs that bring the basis below 0, counting the rows of the file', () => {
    const ctx = costContext();
    planCost({ amount: '-800', cost_category: 'BONUS' }, ctx);

    expect(
      codes(
        planCost(
          { external_id: 'K-2', amount: '-400', cost_category: 'BONUS' },
          ctx,
        ),
      ).errors,
    ).toEqual(['IMPORT_VEHICLE_STOCK_NEGATIVE_COST_BASIS']);
  });

  it('does not check the basis while the price is missing', () => {
    const ctx = costContext({ purchasePrice: new Prisma.Decimal(0) });

    expect(planCost({ amount: '-50' }, ctx).errors).toEqual([]);
  });

  it.each([
    [{ amount: '0' }, {}, 'IMPORT_VALUE_INVALID'],
    [
      { posting_date: '2026-09-15' },
      {},
      'IMPORT_VEHICLE_STOCK_COST_BEFORE_RECEIPT',
    ],
    [{}, { open: false }, 'IMPORT_VEHICLE_STOCK_CAR_CLOSED'],
    [
      { opening_external_id: 'B-9' },
      {},
      'IMPORT_VEHICLE_STOCK_UNKNOWN_OPENING',
    ],
  ])('refuses %o on %o with %s', (row, car, code) => {
    expect(codes(planCost(row, costContext(car))).errors).toContain(code);
  });
});

describe('opening stock totals', () => {
  const empty = { total: 0 } as unknown as ImportJobTotals;

  it('adds number and value by kind and tax scheme and lists cars without price', () => {
    const ctx = context({
      vehicleByExternalId: new Map([
        ['V-1', vehicle()],
        ['V-2', vehicle({ id: 'veh-2', vin: 'VIN2' })],
      ]),
    });
    const rows = [
      plan({}, ctx),
      plan(
        {
          external_id: 'B-2',
          vehicle_external_id: 'V-2',
          purchase_price: '0',
        },
        ctx,
      ),
    ];

    const totals = addOpeningTotals(empty, rows, '2026-12-25').vehicle_stock!;

    expect(totals.groups).toEqual([
      expect.objectContaining({
        site_code: 'MAIN',
        inventory_role: 'USED',
        tax_basis: 'PRIVATE_SELLER',
        count: 2,
        purchase_price: '10000.00',
        net_value: '10000.00',
        without_price: 1,
      }),
    ]);
    expect(totals.cars_without_price).toEqual([
      expect.objectContaining({ vin: 'VIN2', days_in_stock: 100 }),
    ]);
  });

  it('adds the cost rows to the value of each car once', () => {
    const ctx = costContext();
    const rows = [
      planCost({}, ctx),
      planCost({ external_id: 'K-2', amount: '-100' }, ctx),
    ];

    const totals = addOpeningCostTotals(empty, rows).vehicle_stock!;

    expect(totals.groups).toEqual([
      expect.objectContaining({ count: 1, net_value: '1400.00' }),
    ]);
  });
});
