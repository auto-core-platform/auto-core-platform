import { describe, expect, it } from 'vitest';
import { CostBearer, Prisma } from '@prisma/client';
import {
  identityMapping,
  laborCells,
  LINE_HEADERS,
  partCells,
  textCells,
} from './open-workshop-order-import.fixture.js';
import {
  planOpenOrderLineRows,
  type LinePlanContext,
} from './open-workshop-order-import.line-plan.js';
import { normalizeOpenOrderLineRow } from './open-workshop-order-import.rows.js';

const order = {
  id: 'wo-1',
  open: true,
  cancelled: false,
  payer_id: 'c-1',
  vehicle_brand_id: null,
  tax_country: 'AT' as const,
};

function context(overrides: Partial<LinePlanContext> = {}): LinePlanContext {
  return {
    options: {},
    splitInvoicing: true,
    customerIds: new Map([
      ['C001', 'c-1'],
      ['C002', 'c-2'],
      ['C003', 'c-3'],
    ]),
    configuredPayers: [
      {
        cost_bearer: CostBearer.GOODWILL,
        payer_customer_id: 'c-2',
        brand_id: null,
        labor_price_group: null,
      },
    ],
    lineIds: new Map(),
    tasks: new Map([
      ['T001', { id: 't-1', cost_bearer: CostBearer.CUSTOMER, order }],
    ]),
    missingTasks: new Map(),
    orderIds: new Map([['T001', 'wo-1']]),
    laborOperationIds: new Map([['OP001', 'op-1']]),
    parts: new Map([['P001', { id: 'p-1', unit: 'pcs' }]]),
    returned: new Map(),
    deletedIds: new Set(),
    ...overrides,
  };
}

function plan(cells: Record<string, string>[], ctx = context()) {
  return planOpenOrderLineRows(
    cells.map((record, index) => ({
      rowNo: index + 1,
      externalId: record.external_id,
      taskExternalId: record.task_external_id,
      normalized: normalizeOpenOrderLineRow(
        record,
        identityMapping(LINE_HEADERS),
      ),
    })),
    ctx,
  ).map((row) => ({
    action: row.action,
    codes: [...row.errors, ...row.warnings].map((issue) => issue.code),
    line: row.normalized,
    params: [...row.errors, ...row.warnings].map((issue) => issue.params),
  }));
}

const payer = (
  cost_bearer: CostBearer,
  hourly_rate: number | null,
  is_active = true,
) => ({
  cost_bearer,
  payer_customer_id: 'c-2',
  brand_id: null,
  labor_price_group:
    hourly_rate === null
      ? null
      : { hourly_rate: new Prisma.Decimal(hourly_rate), is_active },
});

/** Two rows of one 1 h line: `customer` and `goodwill` name their external ids. */
const splitRows = (
  price: string,
  ids: { customer: string; goodwill: string },
  nets: { customer: string; goodwill: string },
  overrides: Record<string, string> = {},
) => {
  const shared = {
    unit_price_net: price,
    allocation_group_external_id: 'G001',
    allocation_basis_points: '5000',
    ...overrides,
  };
  return [
    laborCells({
      ...shared,
      external_id: ids.customer,
      net_amount: nets.customer,
    }),
    laborCells({
      ...shared,
      external_id: ids.goodwill,
      line_no: '2',
      net_amount: nets.goodwill,
      cost_bearer: 'GOODWILL',
      payer_customer_external_id: 'C002',
    }),
  ];
};

describe('planOpenOrderLineRows', () => {
  it('links catalog numbers and orders the lines of a task by line_no', () => {
    const rows = plan([
      partCells({ line_no: '20' }),
      laborCells({ external_id: 'L002', line_no: '10' }),
    ]);
    expect(rows.map(({ action, codes }) => [action, codes])).toEqual([
      ['CREATE', []],
      ['CREATE', []],
    ]);
    expect(rows[0].line).toMatchObject({
      catalog_item_id: 'p-1',
      position: 1,
      issued: null,
    });
    expect(rows[1].line).toMatchObject({
      labor_operation_id: 'op-1',
      position: 0,
    });
  });

  it('counts an issued part in full unless the file names a part of it', () => {
    const issued = { stock_state: 'ISSUED_BEFORE_CUTOVER' };
    const rows = plan([
      partCells(issued),
      partCells({
        ...issued,
        external_id: 'L002',
        line_no: '2',
        issued_quantity: '1.500',
      }),
      partCells({
        ...issued,
        external_id: 'L003',
        line_no: '3',
        part_external_id: 'P404',
      }),
    ]);
    expect(rows.map(({ line }) => line?.issued)).toEqual([
      '4.000',
      '1.500',
      null,
    ]);
    expect(rows[2].codes).toEqual(['IMPORT_ORDER_LINE_FREE_TEXT']);
  });

  it('warns about a dropped reservation, another unit, an unknown tax code and payer references', () => {
    const [row] = plan([
      partCells({
        stock_state: 'RESERVED_NOT_ISSUED',
        unit: 'l',
        vat_code: 'REDUCED',
        payer_metadata_json: '{"cost_centre":"K1"}',
      }),
    ]);
    expect(row.action).toBe('CREATE');
    expect(row.codes.sort()).toEqual([
      'IMPORT_ORDER_LINE_REFERENCES_NOT_KEPT',
      'IMPORT_ORDER_LINE_RESERVATION_DROPPED',
      'IMPORT_ORDER_LINE_TAX_CODE_UNKNOWN',
      'IMPORT_ORDER_LINE_UNIT_MISMATCH',
    ]);
  });

  it('puts discounts into the unit price and reports cents lost by rounding', () => {
    const [even, odd] = plan([
      laborCells({ discount_pct: '10.00', net_amount: '90.00' }),
      partCells({
        external_id: 'L002',
        line_no: '2',
        quantity: '3.000',
        allocated_order_discount_net: '1.00',
        net_amount: '29.00',
      }),
    ]);
    expect(even).toMatchObject({ codes: [], line: { unit_price: '90.00' } });
    expect(odd).toMatchObject({
      codes: ['IMPORT_ORDER_LINE_ROUNDING'],
      line: { unit_price: '9.67' },
    });
  });

  it.each([
    ['1000.000', '0.05', '10.00', '45.00'],
    ['100.000', '0.01', '60.00', '0.40'],
    ['10.000', '0.01', '60.00', '0.04'],
  ])(
    'refuses %s x %s less %s % because no unit price in cents gives %s',
    (quantity, unit_price_net, discount_pct, net_amount) => {
      expect(
        plan([
          partCells({ quantity, unit_price_net, discount_pct, net_amount }),
        ]),
      ).toMatchObject([
        { action: 'ERROR', codes: ['IMPORT_ORDER_LINE_ROUNDING_TOO_LARGE'] },
      ]);
    },
  );

  it('warns when the labor rate of the payer changes the amount, not for parts, internal work or an inactive rate', () => {
    const warranty = {
      cost_bearer: 'WARRANTY',
      payer_customer_external_id: 'C002',
    };
    const cells = [
      laborCells(warranty),
      partCells({ ...warranty, external_id: 'L002', line_no: '2' }),
      laborCells({
        external_id: 'L003',
        line_no: '3',
        cost_bearer: 'INTERNAL',
        payer_customer_external_id: '',
      }),
    ];
    const rated = (active: boolean) =>
      context({
        configuredPayers: [
          payer(CostBearer.WARRANTY, 80, active),
          payer(CostBearer.INTERNAL, 80, active),
        ],
      });
    const rows = plan(cells, rated(true));
    expect(rows.map(({ codes }) => codes)).toEqual([
      ['IMPORT_ORDER_LINE_PAYER_RATE'],
      [],
      [],
    ]);
    expect(rows[0].params).toEqual([{ imported: '100.00', billed: '80.00' }]);
    expect(plan(cells, rated(false)).flatMap(({ codes }) => codes)).toEqual([]);
  });

  it('names the goodwill share of a split at the labor rate of the payer', () => {
    const [merged] = plan(
      splitRows(
        '100.00',
        { customer: 'L001', goodwill: 'L002' },
        { customer: '50.00', goodwill: '50.00' },
      ),
      context({ configuredPayers: [payer(CostBearer.GOODWILL, 80)] }),
    );
    expect(merged.codes).toEqual(['IMPORT_ORDER_LINE_PAYER_RATE']);
    expect(merged.params).toEqual([{ imported: '50.00', billed: '40.00' }]);
  });

  it('warns when ACP gives the odd cent of a split to the other payer', () => {
    const nets = { customer: '50.01', goodwill: '50.00' };
    const same = plan(
      splitRows('100.01', { customer: 'L001', goodwill: 'L002' }, nets),
    );
    expect(same[0].codes).toEqual([]);
    const other = plan(
      splitRows(
        '100.01',
        { customer: 'L002', goodwill: 'L001' },
        { customer: '50.00', goodwill: '50.01' },
      ),
    );
    expect(other[0].codes).toEqual(['IMPORT_ORDER_SPLIT_ROUNDING']);
    expect(other[0].params).toEqual([{ file: '50.00', billed: '50.01' }]);
  });

  it('takes a customer share only from a split and only when it matches the basis points', () => {
    const goodwill = {
      cost_bearer: 'GOODWILL',
      payer_customer_external_id: 'C002',
    };
    const invalid = { action: 'ERROR', codes: ['IMPORT_VALUE_INVALID'] };
    expect(
      plan([laborCells({ ...goodwill, customer_share_pct: '30.00' })]),
    ).toMatchObject([invalid]);
    const [whole] = plan([
      laborCells({ ...goodwill, customer_share_pct: '0.00' }),
    ]);
    expect(whole).toMatchObject({
      action: 'CREATE',
      line: { customer_share_pct: null },
    });
    const split = (share: string) =>
      plan(
        splitRows(
          '100.00',
          { customer: 'L001', goodwill: 'L002' },
          { customer: '50.00', goodwill: '50.00' },
          { customer_share_pct: share },
        ),
      );
    expect(split('40.00')).toMatchObject([invalid, invalid]);
    expect(split('50.00')).toMatchObject([
      { action: 'CREATE', codes: [] },
      { action: 'SKIP' },
    ]);
  });

  it('refuses a net amount that does not follow from quantity, price and discounts', () => {
    expect(plan([laborCells({ net_amount: '99.99' })])).toMatchObject([
      { action: 'ERROR', codes: ['IMPORT_ORDER_LINE_NET_MISMATCH'] },
    ]);
  });

  it('refuses another payer than the one ACP will bill', () => {
    const goodwill = { cost_bearer: 'GOODWILL' };
    const rows = plan([
      laborCells({ payer_customer_external_id: 'C002' }),
      laborCells({
        ...goodwill,
        external_id: 'L002',
        line_no: '2',
        payer_customer_external_id: 'C003',
      }),
      laborCells({
        ...goodwill,
        external_id: 'L003',
        line_no: '3',
        payer_customer_external_id: 'C002',
      }),
      laborCells({
        external_id: 'L004',
        line_no: '4',
        payer_customer_external_id: 'C404',
      }),
      laborCells({
        external_id: 'L005',
        line_no: '5',
        payer_customer_external_id: '',
      }),
    ]);
    expect(rows.map(({ codes }) => codes)).toEqual([
      ['IMPORT_ORDER_PAYER_MISMATCH'],
      ['IMPORT_ORDER_PAYER_MISMATCH'],
      ['IMPORT_ORDER_SIBLING_REFUSED'],
      ['IMPORT_UNKNOWN_CUSTOMER'],
      ['IMPORT_VALUE_REQUIRED'],
    ]);
  });

  it('only warns while no goodwill payer is configured', () => {
    const [row] = plan(
      [
        laborCells({
          cost_bearer: 'GOODWILL',
          payer_customer_external_id: 'C002',
        }),
      ],
      context({ configuredPayers: [] }),
    );
    expect(row).toMatchObject({
      action: 'CREATE',
      codes: ['COST_BEARER_PAYER_MISSING'],
    });
  });

  it('gives the left-over cent of a goodwill split to the larger remainder and merges both rows', () => {
    const share = (points: string, net: string, overrides: object) =>
      laborCells({
        unit_price_net: '0.01',
        net_amount: net,
        allocation_group_external_id: 'G001',
        allocation_basis_points: points,
        ...overrides,
      });
    const [merged, partner] = plan([
      share('3333', '0.00', {}),
      share('6667', '0.01', {
        external_id: 'L002',
        line_no: '2',
        cost_bearer: 'GOODWILL',
        payer_customer_external_id: 'C002',
      }),
    ]);
    expect(merged).toMatchObject({
      action: 'CREATE',
      line: {
        cost_bearer: 'GOODWILL',
        customer_share_pct: '33.33',
        member_external_ids: ['L001', 'L002'],
      },
    });
    expect(partner).toMatchObject({
      action: 'SKIP',
      codes: ['IMPORT_ORDER_SPLIT_MERGED'],
    });
  });

  it('refuses every row of a split ACP cannot show', () => {
    const half = {
      net_amount: '50.00',
      allocation_group_external_id: 'G001',
      allocation_basis_points: '5000',
    };
    const second = { ...half, external_id: 'L002', line_no: '2' };
    const refused = [
      { action: 'ERROR', codes: ['IMPORT_ORDER_SPLIT_UNSUPPORTED'] },
      { action: 'ERROR', codes: ['IMPORT_ORDER_SPLIT_UNSUPPORTED'] },
    ];
    expect(plan([laborCells(half), laborCells(second)])).toMatchObject(refused);
    expect(
      plan([
        laborCells(half),
        laborCells({
          ...second,
          quantity: '2.000',
          cost_bearer: 'GOODWILL',
          payer_customer_external_id: 'C002',
        }),
      ]),
    ).toMatchObject(refused);
  });

  it('keeps a text as a text and refuses a line number used twice', () => {
    expect(plan([textCells()])).toMatchObject([
      { action: 'CREATE', codes: [] },
    ]);
    const [text, twice] = plan([
      textCells(),
      laborCells({ external_id: 'L002' }),
    ]);
    expect(text.codes).toEqual(['IMPORT_ORDER_SIBLING_REFUSED']);
    expect(twice).toMatchObject({
      action: 'ERROR',
      codes: ['IMPORT_VALUE_INVALID'],
    });
  });

  it('refuses a line for an order that was started in ACP', () => {
    const tasks = new Map([
      [
        'T001',
        {
          id: 't-1',
          cost_bearer: CostBearer.CUSTOMER,
          order: { ...order, open: false },
        },
      ],
    ]);
    expect(plan([laborCells()], context({ tasks }))).toMatchObject([
      { action: 'ERROR', codes: ['IMPORT_ORDER_NOT_OPEN'] },
    ]);
  });

  it('takes over no line of an order when one of its rows is refused, also from a refused task', () => {
    const other = { task_external_id: 'T002' };
    const ctx = () =>
      context({
        tasks: new Map([
          ['T001', { id: 't-1', cost_bearer: CostBearer.CUSTOMER, order }],
          [
            'T002',
            {
              id: 't-2',
              cost_bearer: CostBearer.CUSTOMER,
              order: { ...order, id: 'wo-2' },
            },
          ],
        ]),
        orderIds: new Map([
          ['T001', 'wo-1'],
          ['T002', 'wo-2'],
          ['T003', 'wo-1'],
        ]),
        missingTasks: new Map([['T003', 'REFUSED']]),
      });
    const good = laborCells();
    const free = laborCells({ ...other, external_id: 'L009' });
    const blockers: Array<[Record<string, string>, string]> = [
      [
        partCells({
          external_id: 'L002',
          line_no: '2',
          quantity: '-1.000',
          net_amount: '-10.00',
        }),
        'IMPORT_ORDER_LINE_NEGATIVE',
      ],
      [
        laborCells({
          external_id: 'L002',
          line_no: '2',
          payer_customer_external_id: 'C002',
        }),
        'IMPORT_ORDER_PAYER_MISMATCH',
      ],
      [
        laborCells({ external_id: 'L002', task_external_id: 'T003' }),
        'IMPORT_ORDER_PARENT_REFUSED',
      ],
    ];
    for (const [blocker, code] of blockers) {
      const [first, second, third] = plan([good, blocker, free], ctx());
      expect(first).toMatchObject({
        action: 'ERROR',
        codes: ['IMPORT_ORDER_SIBLING_REFUSED'],
        params: [{ row: '2', line: 'L002' }],
        line: { order_id: 'wo-1' },
      });
      expect(second).toMatchObject({
        action: 'ERROR',
        codes: [code],
        line: { order_id: 'wo-1' },
      });
      expect(third).toMatchObject({ action: 'CREATE', codes: [] });
    }
  });

  describe('tax code', () => {
    const inCountry = (tax_country: 'AT' | 'DE', options = {}) =>
      context({
        options,
        tasks: new Map([
          [
            'T001',
            {
              id: 't-1',
              cost_bearer: CostBearer.CUSTOMER,
              order: { ...order, tax_country },
            },
          ],
        ]),
      });
    const read = (
      vat_code: string,
      country: 'AT' | 'DE',
      options = {},
      cells: Record<string, string> = {},
    ) =>
      plan(
        [laborCells({ vat_code, ...cells })],
        inCountry(country, options),
      )[0];

    const UNKNOWN = ['IMPORT_ORDER_LINE_TAX_CODE_UNKNOWN'];
    const ZERO = ['IMPORT_ORDER_LINE_ZERO_RATE'];
    const CORE = ['IMPORT_ORDER_LINE_CORE_TAX'];

    it.each([
      ['VAT20', 'AT', '20.00', []],
      ['AT_VAT20', 'AT', '20.00', []],
      ['VAT13', 'AT', '13.00', []],
      ['VAT10', 'AT', '10.00', []],
      ['VAT0', 'AT', '0.00', ZERO],
      ['VAT19', 'DE', '19.00', []],
      ['DE_VAT7.00', 'DE', '7.00', []],
      ['DE_VAT0', 'DE', '0.00', ZERO],
      ['DE_CORE_VAT19', 'DE', '19.00', CORE],
      ['VAT120', 'AT', null, UNKNOWN],
      ['REVERSE20', 'AT', null, UNKNOWN],
      ['constructor', 'AT', null, UNKNOWN],
    ] as const)(
      'takes %s in %s over with the rate %s',
      (vatCode, country, tax_rate, codes) => {
        expect(read(vatCode, country)).toMatchObject({
          action: 'CREATE',
          codes,
          line: { tax_rate },
        });
      },
    );

    it.each([
      ['VAT19', 'AT', '20, 13, 10, 0'],
      ['AT_VAT20', 'DE', '19, 7, 0'],
      ['DE_VAT16', 'DE', '19, 7, 0'],
      ['CORE_VAT16', 'DE', '19, 7, 0'],
    ] as const)(
      'refuses %s in %s, because the country does not have the rate',
      (taxCode, country, allowedRates) => {
        const rate = String(Number(/\d+$/.exec(taxCode)?.[0]));
        expect(read(taxCode, country)).toMatchObject({
          action: 'ERROR',
          codes: ['IMPORT_ORDER_LINE_TAX_RATE_NOT_ALLOWED'],
          params: [{ taxCode, rate, allowedRates }],
        });
      },
    );

    it('lets the option name the rate of a code, also of one ACP reads itself', () => {
      const options = {
        open_order_tax_codes: { EXEMPT: 0, DE_VAT16: 19, X21: 21 },
      };
      expect(read('EXEMPT', 'DE', options)).toMatchObject({
        codes: ZERO,
        line: { tax_rate: '0.00' },
      });
      expect(read('DE_VAT16', 'DE', options)).toMatchObject({
        codes: [],
        line: { tax_rate: '19.00' },
      });
      expect(read('X21', 'DE', options).codes).toEqual([
        'IMPORT_ORDER_LINE_TAX_RATE_NOT_ALLOWED',
      ]);
    });

    it('needs no reason for 0 % on a line without an amount', () => {
      const free = { unit_price_net: '0.00', net_amount: '0.00' };
      expect(read('VAT0', 'DE', {}, free)).toMatchObject({
        codes: [],
        line: { tax_rate: '0.00' },
      });
    });

    it('leaves the rate of internal work to ACP, because it is never invoiced', () => {
      const internal = {
        cost_bearer: 'INTERNAL',
        payer_customer_external_id: '',
      };
      expect(read('DE_VAT16', 'DE', {}, internal)).toMatchObject({
        action: 'CREATE',
        codes: [],
        line: { tax_rate: null },
      });
    });

    it('gives a split line one rate and refuses it when its rows name two', () => {
      const ids = { customer: 'L001', goodwill: 'L002' };
      const nets = { customer: '50.00', goodwill: '50.00' };
      const rows = splitRows('100.00', ids, nets, { vat_code: 'VAT10' });
      expect(plan(rows)).toMatchObject([
        { action: 'CREATE', line: { tax_rate: '10.00' } },
        { action: 'SKIP' },
      ]);
      rows[1].vat_code = 'VAT20';
      expect(plan(rows).map(({ action, codes }) => [action, codes])).toEqual([
        ['ERROR', ['IMPORT_ORDER_SPLIT_UNSUPPORTED']],
        ['ERROR', ['IMPORT_ORDER_SPLIT_UNSUPPORTED']],
      ]);
    });
  });

  it('warns about a fraction the pick list will refuse, for the part that is still to be picked', () => {
    const parts = new Map([
      ['P001', { id: 'p-1', unit: 'pcs' }],
      ['P002', { id: 'p-2', unit: 'l' }],
    ]);
    const rows = plan(
      [
        partCells({ quantity: '1.500', net_amount: '15.00' }),
        partCells({
          external_id: 'L002',
          line_no: '2',
          part_external_id: 'P002',
          unit: 'l',
          quantity: '1.500',
          net_amount: '15.00',
        }),
        partCells({
          external_id: 'L003',
          line_no: '3',
          quantity: '1.500',
          net_amount: '15.00',
          stock_state: 'ISSUED_BEFORE_CUTOVER',
          issued_quantity: '0.500',
        }),
      ],
      context({ parts }),
    );
    expect(rows.map(({ codes }) => codes)).toEqual([
      ['IMPORT_ORDER_LINE_FRACTION_NOT_PICKABLE'],
      [],
      // The rest can be picked, but the half that was issued cannot come back.
      ['IMPORT_ORDER_LINE_ISSUE_NOT_RETURNABLE'],
    ]);
    expect(rows[0].params).toEqual([{ quantity: '1.5', unit: 'pcs' }]);
  });

  it('says so when the order of a new line was cancelled in ACP', () => {
    const tasks = new Map([
      [
        'T001',
        {
          id: 't-1',
          cost_bearer: CostBearer.CUSTOMER,
          order: { ...order, open: false, cancelled: true },
        },
      ],
    ]);
    expect(plan([laborCells()], context({ tasks }))).toMatchObject([
      { action: 'ERROR', codes: ['IMPORT_ORDER_CANCELLED_IN_ACP'] },
    ]);
  });
});
