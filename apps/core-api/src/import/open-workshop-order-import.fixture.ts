import { expectedHeadersForFile } from './migration-csv-dictionary.js';

/** Synthetic rows of the three open order files (made-up numbers, no real data). */
export const ORDER_HEADERS = expectedHeadersForFile('open_orders.csv');
export const TASK_HEADERS = expectedHeadersForFile('open_order_tasks.csv');
export const LINE_HEADERS = expectedHeadersForFile('open_order_lines.csv');

type Cells = Record<string, string>;

export const identityMapping = (headers: string[]): Cells =>
  Object.fromEntries(headers.map((header) => [header, header]));

const row = (headers: string[], values: Cells, overrides: Cells): Cells => ({
  ...Object.fromEntries(headers.map((header) => [header, ''])),
  ...values,
  ...overrides,
});

export const orderCells = (overrides: Cells = {}): Cells =>
  row(
    ORDER_HEADERS,
    {
      external_id: 'O001',
      original_order_no: 'OLD-W01',
      original_order_date: '2026-10-20',
      kind: 'ORDER',
      source_status: 'OPEN',
      partially_invoiced: 'false',
      site_code: 'MAIN',
      customer_external_id: 'C001',
      vehicle_external_id: 'V001',
      odometer: '10000',
      fuel_level: '50',
      reported_issue: 'Service',
      currency: 'EUR',
      expected_net_total: '100.00',
      order_discount_net: '0.00',
    },
    overrides,
  );

export const taskCells = (overrides: Cells = {}): Cells =>
  row(
    TASK_HEADERS,
    {
      external_id: 'T001',
      order_external_id: 'O001',
      task_no: '1',
      title: 'Service',
      cost_bearer: 'CUSTOMER',
    },
    overrides,
  );

const FINANCIAL: Cells = {
  external_id: 'L001',
  task_external_id: 'T001',
  line_no: '1',
  quantity: '1.000',
  discount_pct: '0.00',
  vat_code: 'VAT20',
  payer_customer_external_id: 'C001',
  allocation_basis_points: '10000',
  stock_state: 'NOT_RESERVED',
  allocated_order_discount_net: '0.00',
  payer_metadata_json: '{}',
};

export const laborCells = (overrides: Cells = {}): Cells =>
  row(
    LINE_HEADERS,
    {
      ...FINANCIAL,
      line_kind: 'LABOR',
      labor_operation_external_id: 'OP001',
      description: 'Service durchführen',
      unit: 'h',
      unit_price_net: '100.00',
      net_amount: '100.00',
    },
    overrides,
  );

export const partCells = (overrides: Cells = {}): Cells =>
  row(
    LINE_HEADERS,
    {
      ...FINANCIAL,
      line_kind: 'PART',
      part_external_id: 'P001',
      description: 'Ölfilter',
      quantity: '4.000',
      unit: 'pcs',
      unit_price_net: '10.00',
      net_amount: '40.00',
    },
    overrides,
  );

export const textCells = (overrides: Cells = {}): Cells =>
  row(
    LINE_HEADERS,
    {
      ...FINANCIAL,
      line_kind: 'TEXT',
      description: 'Kunde wartet',
      quantity: '0.000',
      unit: 'text',
      unit_price_net: '0.00',
      net_amount: '0.00',
      vat_code: '',
      payer_customer_external_id: '',
      allocation_basis_points: '0',
    },
    overrides,
  );
