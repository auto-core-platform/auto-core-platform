import { describe, expect, it } from 'vitest';
import { Prisma, WorkshopOrderStatus } from '@prisma/client';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import {
  buildPickListSelect,
  pickRowProgress,
  toPickListRow,
  type PickListOrder,
} from './workshop-pick-list-row.js';

type Line = PickListOrder['tasks'][number]['line_items'][number];

const line = (
  overrides: Partial<Omit<Line, 'quantity'>> & { quantity?: number } = {},
  picked = 0,
): Line => ({
  type: 'PART',
  catalog_item_id: 'c-1',
  part_execution_status: null,
  pick_excluded: false,
  standard_fee_id: null,
  parts_reservations:
    picked === 0
      ? []
      : [
          asFake<Line['parts_reservations'][number]>({
            quantity_staged: new Prisma.Decimal(picked),
            quantity_consumed: new Prisma.Decimal(0),
          }),
        ],
  ...overrides,
  quantity: new Prisma.Decimal(overrides.quantity ?? 2),
});

const free = (overrides: Parameters<typeof line>[0] = {}) =>
  line({ catalog_item_id: null, ...overrides });

describe('pickRowProgress (AUT-4116)', () => {
  it.each([
    [
      'open when no line is staged',
      ['PENDING_PICK', null],
      { done: 0, total: 2, started: 0, state: 'open' },
    ],
    [
      'partial when some lines are staged',
      ['STAGED', 'PENDING_PICK'],
      { done: 1, total: 2, started: 0, state: 'partial' },
    ],
    [
      'ready when every line is staged or consumed',
      ['STAGED', 'CONSUMED'],
      { done: 2, total: 2, started: 0, state: 'ready' },
    ],
    [
      'ignoring cancelled lines',
      ['STAGED', 'CANCELLED'],
      { done: 1, total: 1, started: 0, state: 'ready' },
    ],
  ] as const)('is %s', (_name, statuses, expected) => {
    const lines = statuses.map((part_execution_status) =>
      line({ part_execution_status }),
    );
    expect(pickRowProgress(lines).staging).toEqual(expected);
  });

  it('shows 2 of 3 for a lone line that is staged in part (AUT-4076)', () => {
    const { staging } = pickRowProgress([line({ quantity: 3 }, 2)]);
    expect(staging.quantity).toEqual({ picked: 2, required: 3 });
    expect(staging).toMatchObject({ started: 1, state: 'partial' });
  });

  it.each([
    ['nothing is picked', [line({ quantity: 3 })]],
    [
      'the line is complete',
      [line({ quantity: 3, part_execution_status: 'STAGED' }, 3)],
    ],
    ['there are several lines', [line({}, 1), line({}, 1)]],
    ['a free-text part is open too', [line({ quantity: 3 }, 2), free()]],
  ])('shows no quantity when %s', (_name, lines) => {
    expect(pickRowProgress(lines).staging.quantity).toBeUndefined();
  });

  it('counts open lines out of all pickable ones', () => {
    const lines = ['STAGED', 'PENDING_PICK', 'CANCELLED'] as const;
    expect(
      pickRowProgress(
        lines.map((part_execution_status) => line({ part_execution_status })),
      ).progress,
    ).toEqual({ open: 1, total: 3 });
  });

  it('keeps an order with an open free part from counting as fully staged (AUT-4089)', () => {
    const row = pickRowProgress([
      line({ part_execution_status: 'STAGED' }),
      free(),
    ]);
    expect(row.staging).toEqual({
      done: 1,
      total: 2,
      started: 0,
      state: 'partial',
    });
    expect(row.progress).toEqual({ open: 1, total: 2 });
  });

  it.each([
    ['excluded lines', { pick_excluded: true }],
    ['cancelled lines', { part_execution_status: 'CANCELLED' as const }],
    ['standard fees', { standard_fee_id: 'fee-1' }],
    ['lines without quantity', { quantity: 0 }],
  ])('does not count free-text %s', (_name, patch) => {
    expect(pickRowProgress([free(patch)]).progress).toEqual({
      open: 0,
      total: 0,
    });
  });
});

describe('toPickListRow (AUT-4116)', () => {
  const window = {
    todayStart: new Date('2026-03-09T23:00:00Z'),
    tomorrowStart: new Date('2026-03-10T23:00:00Z'),
    end: new Date('2026-03-11T23:00:00Z'),
  };
  const order = (overrides: Partial<PickListOrder> = {}): PickListOrder => ({
    id: 'o-1',
    order_number: 'WO-1',
    status: WorkshopOrderStatus.IN_PROGRESS,
    priority: null,
    scheduled_start_at: null,
    aborted_at: null,
    staging_location_id: null,
    customer: {
      type: 'PRIVATE',
      company_name: null,
      first_name: 'Erika',
      last_name: 'Muster',
    },
    vehicle: { make: 'VW', model: 'Golf', year: 2019, plate: 'W-1' },
    mechanic: null,
    tasks: [],
    ...overrides,
  });

  it.each([
    ['a person', {}, 'Erika Muster'],
    [
      'a company',
      { type: 'COMPANY' as const, company_name: 'Muster GmbH' },
      'Muster GmbH',
    ],
  ])('names %s', (_name, patch, expected) => {
    const base = order().customer;
    const customer = base && { ...base, ...patch };
    expect(
      toPickListRow(order({ customer }), window, undefined).customer_name,
    ).toBe(expected);
  });

  it('answers null for dealer stock', () => {
    expect(
      toPickListRow(order({ customer: null }), window, undefined),
    ).toMatchObject({ customer_name: null, mechanic_name: null });
  });

  it.each([
    ['cancelled', { status: WorkshopOrderStatus.CANCELLED }],
    ['stopped', { aborted_at: new Date('2026-01-01T00:00:00Z') }],
  ])('asks the box of a %s order back', (_name, patch) => {
    expect(toPickListRow(order(patch), window, undefined)).toMatchObject({
      box_to_return: true,
      pick_stage: 'RETURN',
    });
  });

  it('reads no contact data, prices or costs and scopes lines to the tenant', () => {
    const json = JSON.stringify(buildPickListSelect('tenant-1'));
    for (const column of ['email', 'phone', 'address', 'price', 'cost']) {
      expect(json).not.toContain(column);
    }
    expect(json).toContain('"where":{"tenant_id":"tenant-1"}');
    expect(json).toContain('{"tenant_id":"tenant-1","type":"PART"}');
  });
});
