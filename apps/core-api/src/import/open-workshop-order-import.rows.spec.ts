import { describe, expect, it } from 'vitest';
import {
  identityMapping,
  laborCells,
  LINE_HEADERS,
  ORDER_HEADERS,
  orderCells,
  partCells,
  TASK_HEADERS,
  taskCells,
  textCells,
} from './open-workshop-order-import.fixture.js';
import {
  normalizeOpenOrderLineRow,
  normalizeOpenOrderRow,
  normalizeOpenOrderTaskRow,
} from './open-workshop-order-import.rows.js';

type Cells = Record<string, string>;

const fieldsOf = (result: { issues: Array<{ field?: string }> }) =>
  result.issues.map((issue) => issue.field);
const order = (overrides: Cells = {}, cutover?: string) =>
  normalizeOpenOrderRow(
    orderCells(overrides),
    identityMapping(ORDER_HEADERS),
    cutover,
  );
const task = (overrides: Cells = {}) =>
  normalizeOpenOrderTaskRow(
    taskCells(overrides),
    identityMapping(TASK_HEADERS),
  );
const line = (cells: Cells) =>
  normalizeOpenOrderLineRow(cells, identityMapping(LINE_HEADERS));

describe('open order rows', () => {
  it('reads an order and keeps blank optional cells as null, a zero as zero', () => {
    const { row, issues } = order({ odometer: '0', fuel_level: '' });
    expect(issues).toEqual([]);
    expect(row).toMatchObject({
      original_order_no: 'OLD-W01',
      odometer: 0,
      fuel_level: null,
      bill_to_external_id: null,
    });
  });

  it.each<[string, Cells, string[]]>([
    ['a kind ACP does not know', { kind: 'REPAIR' }, ['kind']],
    [
      'a status of another kind',
      { source_status: 'PLANNED' },
      ['source_status'],
    ],
    ['another currency', { currency: 'USD' }, ['currency']],
    ['a fuel level above 100', { fuel_level: '101' }, ['fuel_level']],
    ['a reserved id prefix', { external_id: 'number:1' }, ['external_id']],
    [
      'an appointment without a start',
      { kind: 'SCHEDULED', source_status: 'PLANNED' },
      ['planned_start_at'],
    ],
    [
      'an end before the start',
      {
        planned_start_at: '2026-11-03T09:00:00Z',
        planned_end_at: '2026-11-03T08:00:00Z',
      },
      ['planned_end_at'],
    ],
  ])('refuses %s', (_label, overrides, fields) => {
    const result = order(overrides);
    expect(result.row).toBeNull();
    expect(fieldsOf(result)).toEqual(fields);
  });

  it('refuses an order dated after the cutover day', () => {
    expect(fieldsOf(order({}, '2026-10-19'))).toEqual(['original_order_date']);
    expect(order({}, '2026-10-20').issues).toEqual([]);
  });
});

describe('open order task rows', () => {
  it('reads a task and refuses a payer on internal work', () => {
    expect(task().row).toMatchObject({ task_no: 1, complaint_text: null });
    expect(
      fieldsOf(
        task({ cost_bearer: 'INTERNAL', payer_customer_external_id: 'C001' }),
      ),
    ).toEqual(['payer_customer_external_id']);
  });
});

describe('open order line rows', () => {
  it('reads labor, part and text lines', () => {
    for (const cells of [laborCells(), partCells(), textCells()]) {
      expect(line(cells).issues).toEqual([]);
    }
  });

  it.each<[string, Cells, string[]]>([
    [
      'labor without its number',
      laborCells({ labor_operation_external_id: '' }),
      ['labor_operation_external_id'],
    ],
    [
      'a part number on labor',
      laborCells({ part_external_id: 'P001' }),
      ['part_external_id'],
    ],
    ['labor in another unit', laborCells({ unit: 'AW' }), ['unit']],
    ['a zero quantity', laborCells({ quantity: '0.000' }), ['quantity']],
    ['a line without a tax code', laborCells({ vat_code: '' }), ['vat_code']],
    [
      'a share without a group',
      laborCells({ allocation_basis_points: '5000' }),
      ['allocation_basis_points'],
    ],
    [
      'a priced text',
      textCells({ unit_price_net: '5.00' }),
      ['unit_price_net'],
    ],
    [
      'payer references that are no object',
      laborCells({ payer_metadata_json: '[]' }),
      ['payer_metadata_json'],
    ],
    [
      'issued labor',
      laborCells({ stock_state: 'ISSUED_BEFORE_CUTOVER' }),
      ['stock_state'],
    ],
    [
      'an issued quantity on a part that was not issued',
      partCells({ issued_quantity: '1.000' }),
      ['issued_quantity'],
    ],
    [
      'more issued than ordered',
      partCells({
        stock_state: 'ISSUED_BEFORE_CUTOVER',
        issued_quantity: '5.000',
      }),
      ['issued_quantity'],
    ],
  ])('refuses %s', (_label, cells, fields) => {
    const result = line(cells);
    expect(result.row).toBeNull();
    expect(fieldsOf(result)).toEqual(fields);
  });

  const deductionCells = (overrides: Cells = {}) =>
    laborCells({
      line_kind: 'FEE',
      labor_operation_external_id: '',
      unit: 'pcs',
      unit_price_net: '-20.00',
      net_amount: '-20.00',
      ...overrides,
    });

  it('accepts a deduction: a free fee line with a negative price (AUT-4378)', () => {
    const result = line(deductionCells());
    expect(result.issues).toEqual([]);
    expect(result.row).not.toBeNull();
  });

  it.each<Cells>([
    { quantity: '-1.000' },
    { net_amount: '20.00' },
    { line_kind: 'LABOR', labor_operation_external_id: 'OP001' },
    { cost_bearer: 'WARRANTY' },
  ])('refuses a deduction with %j', (overrides) => {
    expect(line(deductionCells(overrides)).row).toBeNull();
  });

  it.each<Cells>([
    { quantity: '-1.000' },
    { unit_price_net: '-10.00' },
    { net_amount: '-40.00' },
  ])('reports a negative line with its own code: %j', (overrides) => {
    expect(line(partCells(overrides)).issues.map(({ code }) => code)).toEqual([
      'IMPORT_ORDER_LINE_NEGATIVE',
    ]);
  });
});
