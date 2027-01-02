import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveLocalesRoot } from '../common/i18n/locales-root.js';
import {
  identityMapping,
  ORDER_HEADERS,
  orderCells,
} from './open-workshop-order-import.fixture.js';
import {
  planOpenOrderRow,
  quotesAfterOrders,
  type LiveOrder,
  type OrderPlanContext,
} from './open-workshop-order-import.order-plan.js';
import { normalizeOpenOrderRow } from './open-workshop-order-import.rows.js';
import { originalOrderNumbers } from './open-workshop-order-import.types.js';

const DAY_MS = 86_400_000;
const instant = (days: number, hour: number) =>
  `${new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10)}T${hour}:00:00Z`;

const customer = (id: string, overrides: object = {}) => ({
  id,
  type: 'COMPANY' as const,
  company_name: 'Alpha GmbH',
  first_name: '',
  last_name: '',
  address_street: 'Testgasse 1',
  address_zip: '1010',
  address_city: 'Wien',
  address_country: 'AT',
  block_level: 'NONE' as const,
  ...overrides,
});

function context(overrides: Partial<OrderPlanContext> = {}): OrderPlanContext {
  return {
    options: {},
    orderIds: new Map(),
    cancelledOrders: new Set(),
    customers: new Map([
      ['C001', customer('c-1')],
      ['C002', customer('c-2')],
    ]),
    vehicles: new Map([
      ['V001', { id: 'v-1', vin: 'TESTVN00000000001', mileage: 9000 }],
    ]),
    sites: new Map([
      ['MAIN', { id: 's-1', is_active: true, timezone: 'Europe/Vienna' }],
    ]),
    liveOrders: new Map(),
    storedPayers: { parties: new Map(), names: new Map() },
    seenExternalIds: new Map(),
    ...overrides,
  };
}

function plan(overrides: Record<string, string>, ctx = context(), rowNo = 1) {
  const { row } = normalizeOpenOrderRow(
    orderCells(overrides),
    identityMapping(ORDER_HEADERS),
  );
  const result = planOpenOrderRow(rowNo, row!, ctx);
  return {
    ...result,
    codes: [...result.errors, ...result.warnings].map((issue) => issue.code),
  };
}

const appointment = (start: string, end = '') => ({
  kind: 'SCHEDULED',
  source_status: 'PLANNED',
  odometer: '',
  fuel_level: '',
  planned_start_at: start,
  planned_end_at: end,
});

const live = (overrides: Partial<LiveOrder> = {}): LiveOrder => ({
  id: 'live-1',
  site_id: 's-1',
  order_number: 'WO-1',
  status: 'INTAKE',
  scheduled_start_at: null,
  scheduled_end_at: null,
  from_file: false,
  empty_import: false,
  ...overrides,
});

describe('planOpenOrderRow', () => {
  it('warns when an imported order was partly invoiced in the old system or cancelled in ACP', () => {
    const imported = { orderIds: new Map([['O001', 'wo-1']]) };
    expect(plan({}, context(imported))).toMatchObject({
      action: 'SKIP',
      codes: [],
    });
    const invoiced = plan({ partially_invoiced: 'true' }, context(imported));
    expect(invoiced).toMatchObject({
      action: 'SKIP',
      entity_id: 'wo-1',
      codes: ['IMPORT_ORDER_INVOICED_AFTER_IMPORT'],
    });
    const cancelled = context({
      ...imported,
      cancelledOrders: new Set(['O001']),
    });
    expect(plan({}, cancelled)).toMatchObject({
      action: 'SKIP',
      codes: ['IMPORT_ORDER_CANCELLED_IN_ACP'],
    });
  });

  it('imports a cancelled order again only when asked to, and never a partly invoiced one', () => {
    const cancelled = () =>
      context({
        options: { open_order_reimport_cancelled: true },
        orderIds: new Map([['O001', 'wo-1']]),
        cancelledOrders: new Set(['O001']),
      });
    const again = plan({}, cancelled());
    expect(again).toMatchObject({
      action: 'CREATE',
      entity_id: null,
      codes: ['IMPORT_ORDER_IMPORTED_AGAIN'],
      normalized: { replaces_entity_id: 'wo-1' },
    });
    expect(plan({ partially_invoiced: 'true' }, cancelled())).toMatchObject({
      action: 'SKIP',
      codes: ['IMPORT_ORDER_PARTIALLY_INVOICED'],
    });
    const running = { ...cancelled(), cancelledOrders: new Set<string>() };
    expect(plan({}, running)).toMatchObject({ action: 'SKIP', codes: [] });
  });

  it('says that customer or vehicle are missing in the file, not that they are unknown', () => {
    expect(
      plan({ customer_external_id: '', vehicle_external_id: '' }).codes,
    ).toEqual([
      'IMPORT_ORDER_CUSTOMER_MISSING',
      'IMPORT_ORDER_VEHICLE_MISSING',
    ]);
  });

  it.each([
    ['de', 'als Kundenauftrag mit Arbeitspositionen'],
    ['en', 'as a sales order with labor lines'],
  ])(
    'WHEN an order names no vehicle THEN the %s text points to the sales order (AUT-4369)',
    (language, hint) => {
      const file = join(resolveLocalesRoot(process.cwd()), language, 'errors.json');
      const { codes } = JSON.parse(readFileSync(file, 'utf8')) as {
        codes: Record<string, string>;
      };
      expect(codes.IMPORT_ORDER_VEHICLE_MISSING).toContain(hint);
    },
  );

  it('AUT-4623: names the payer ACP would take when the file names none', () => {
    const storedPayers = {
      parties: new Map(),
      names: new Map([['c-2', 'Beta Leasing GmbH']]),
    };
    const customers = new Map([
      ['C001', customer('c-1', { default_bill_to_customer_id: 'c-2' })],
      ['C002', customer('c-2')],
    ]);
    expect(plan({}, context({ customers, storedPayers })).warnings).toEqual([
      expect.objectContaining({
        code: 'IMPORT_ORDER_PAYER_INFERRED',
        params: { payerName: 'Beta Leasing GmbH' },
      }),
    ]);
    const named = plan(
      { bill_to_external_id: 'C001' },
      context({ customers, storedPayers }),
    );
    expect(named.codes).toEqual([]);
  });

  it('reports an incomplete address once when the customer pays', () => {
    const incomplete = context({
      customers: new Map([['C001', customer('c-1', { address_zip: '' })]]),
    });
    expect(plan({ bill_to_external_id: 'C001' }, incomplete).codes).toEqual([
      'CUSTOMER_IDENTITY_INCOMPLETE',
    ]);
  });

  it('plans a quote after the order of the same vehicle, wherever the file has it', () => {
    const rows = [
      { external_id: 'Q1', kind: 'QUOTE', vehicle_external_id: 'V001' },
      { external_id: 'Q2', kind: 'QUOTE', vehicle_external_id: 'V002' },
      { external_id: 'S1', kind: 'SCHEDULED', vehicle_external_id: 'V001' },
      { external_id: 'O1', kind: 'ORDER', vehicle_external_id: 'V001' },
      { external_id: 'O2', kind: 'ORDER', vehicle_external_id: 'V003' },
    ] as const;
    expect(quotesAfterOrders(rows).map((row) => row.external_id)).toEqual([
      'Q2',
      'S1',
      'O1',
      'Q1',
      'O2',
    ]);
  });

  it('stores the bill-to only when it is another customer', () => {
    expect(plan({ bill_to_external_id: 'C002' }).normalized).toMatchObject({
      customer_id: 'c-1',
      bill_to_customer_id: 'c-2',
    });
    expect(plan({ bill_to_external_id: 'C001' }).normalized).toMatchObject({
      bill_to_customer_id: null,
    });
  });

  it('takes missing km from the vehicle and leaves missing fuel open, with a warning', () => {
    const result = plan({ odometer: '', fuel_level: '' });
    expect(result.codes).toEqual(['IMPORT_ORDER_INTAKE_VALUES_MISSING']);
    expect(result.normalized).toMatchObject({
      odometer: 9000,
      odometer_supplied: false,
      fuel_level: null,
    });
  });

  it('gives an appointment without an end one hour and asks for no intake values', () => {
    const start = instant(10, 10);
    const result = plan(appointment(start));
    expect(result.codes).toEqual(['IMPORT_ORDER_END_ESTIMATED']);
    expect(result.normalized).toMatchObject({
      odometer: null,
      planned_end_at: new Date(Date.parse(start) + 3_600_000).toISOString(),
    });
  });

  it('refuses an appointment outside the planner range but only drops such dates of a running job', () => {
    const dates = {
      planned_start_at: '1999-01-04T10:00:00Z',
      planned_end_at: '1999-01-04T11:00:00Z',
    };
    const scheduled = plan({ ...appointment(''), ...dates });
    expect(scheduled.action).toBe('ERROR');
    const running = plan(dates);
    expect(running.codes).toEqual(['IMPORT_ORDER_DATES_DROPPED']);
    expect(running.normalized).toMatchObject({
      planned_start_at: null,
      planned_end_at: null,
    });
  });

  it('refuses a fully blocked customer or bill-to and only warns for an invoicing block', () => {
    const ctx = context({
      customers: new Map([
        ['C001', customer('c-1')],
        ['C002', customer('c-2', { block_level: 'ALL', address_street: null })],
        [
          'C003',
          customer('c-3', { block_level: 'INVOICING', address_street: null }),
        ],
      ]),
    });
    expect(plan({ bill_to_external_id: 'C002' }, ctx)).toMatchObject({
      action: 'ERROR',
      codes: expect.arrayContaining(['CUSTOMER_BLOCKED_ORDERS']) as string[],
    });
    expect(
      plan({ external_id: 'O003', bill_to_external_id: 'C003' }, ctx),
    ).toMatchObject({
      action: 'CREATE',
      codes: ['CUSTOMER_IDENTITY_INCOMPLETE', 'CUSTOMER_BLOCKED_INVOICING'],
    });
    expect(
      plan({ external_id: 'O002', customer_external_id: 'C002' }, ctx),
    ).toMatchObject({ action: 'ERROR', codes: ['CUSTOMER_BLOCKED_ORDERS'] });
  });

  it('compares the VIN without spaces and case', () => {
    expect(plan({ vin_snapshot: 'testvn 00000000001' }).codes).toEqual([]);
    expect(plan({ vin_snapshot: 'TESTVN00000000002' }).codes).toEqual([
      'IMPORT_ORDER_VIN_MISMATCH',
    ]);
  });

  it('refuses a closed site', () => {
    const sites = new Map([
      ['MAIN', { id: 's-1', is_active: false, timezone: 'Europe/Vienna' }],
    ]);
    expect(plan({}, context({ sites })).codes).toEqual([
      'IMPORT_ORDER_SITE_UNKNOWN',
    ]);
  });

  it('takes a second order over and names the open one of the same site only (AUT-4395)', () => {
    const withLive = (order: LiveOrder) =>
      plan({}, context({ liveOrders: new Map([['v-1', [order]]]) }));
    expect(withLive(live())).toMatchObject({
      action: 'CREATE',
      codes: ['VEHICLE_HAS_ACTIVE_ORDER'],
      errors: [],
      warnings: [{ params: { orderNumber: 'WO-1' } }],
      normalized: { accepted_order_ids: ['live-1'] },
    });
    expect(withLive(live({ site_id: 's-2' })).codes).toEqual([]);
    expect(withLive(live({ status: 'SCHEDULED' })).codes).toEqual([]);
  });

  it('warns once for every open order of the vehicle, also one of the file', () => {
    const ctx = context({
      liveOrders: new Map([
        ['v-1', [live(), live({ id: 'live-2', order_number: 'WO-2' })]],
      ]),
    });
    expect(plan({}, ctx).codes).toEqual([
      'VEHICLE_HAS_ACTIVE_ORDER',
      'VEHICLE_HAS_ACTIVE_ORDER',
    ]);
    const next = plan({ external_id: 'O002' }, ctx, 2);
    expect(next.codes).toContain('IMPORT_ORDER_SECOND_FOR_VEHICLE');
    expect(next.normalized).toMatchObject({
      accepted_order_ids: ['live-1', 'live-2'],
    });
  });

  it('allows appointments of one vehicle on different days, not on the same day', () => {
    const ctx = context();
    const at = (id: string, days: number, hour: number, rowNo: number) =>
      plan(
        {
          ...appointment(instant(days, hour), instant(days, hour + 1)),
          external_id: id,
        },
        ctx,
        rowNo,
      ).codes;
    expect(at('O001', 10, 10, 1)).toEqual([]);
    expect(at('O002', 12, 10, 2)).toEqual([]);
    expect(at('O003', 10, 13, 3)).toEqual(['IMPORT_ORDER_SECOND_FOR_VEHICLE']);
  });

  it('skips an imported order and says so when an update was asked for', () => {
    const orderIds = new Map([['O001', 'wo-1']]);
    expect(plan({}, context({ orderIds }))).toMatchObject({
      action: 'SKIP',
      entity_id: 'wo-1',
      codes: [],
    });
    expect(
      plan({}, context({ orderIds, options: { update_existing: true } })).codes,
    ).toEqual(['IMPORT_ORDER_NOT_UPDATED']);
  });

  it('takes quotes only with the option and from the cut-off day on', () => {
    const quote = (options: OrderPlanContext['options']) =>
      plan({ kind: 'QUOTE' }, context({ options })).action;
    const draft = { open_order_quotes: 'draft_estimate' as const };
    expect(quote({})).toBe('SKIP');
    expect(quote(draft)).toBe('CREATE');
    expect(quote({ ...draft, open_order_quotes_from: '2026-10-20' })).toBe(
      'CREATE',
    );
    expect(quote({ ...draft, open_order_quotes_from: '2026-10-21' })).toBe(
      'SKIP',
    );
  });
});

describe('originalOrderNumbers', () => {
  it('returns the number people know per source, not the technical ids', () => {
    const mapping = (source_system: string, external_id: string) => ({
      source_system,
      external_id,
    });
    expect(
      originalOrderNumbers([
        mapping('old-a', '17'),
        mapping('old-a', 'number:17:OLD:W01'),
        mapping('old-b', '18'),
      ]),
    ).toEqual([mapping('old-a', 'OLD:W01')]);
  });
});
