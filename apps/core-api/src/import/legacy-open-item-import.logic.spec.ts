import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  planOpenItemRows,
  type NormalizedOpenItemRow,
  type OpenItemPlanContext,
} from './legacy-open-item-import.logic.js';

const HEADERS = [
  'external_id',
  'document_external_id',
  'customer_external_id',
  'legal_entity_code',
  'site_code',
  'doc_type',
  'doc_no',
  'doc_date',
  'due_date',
  'currency',
  'original_amount',
  'remaining_amount',
  'balance_as_of',
  'instalments',
  'legal_hold',
];
const MAPPING = Object.fromEntries(HEADERS.map((header) => [header, header]));

const CONTEXT: OpenItemPlanContext = {
  customerIdByExternalId: new Map([['C001', 'customer-1']]),
  legalEntities: [{ id: 'entity-1', name: 'Seller A' }],
  cutoverDate: '2026-11-30',
};

function record(overrides: Record<string, string> = {}) {
  return {
    external_id: 'OI001',
    document_external_id: 'H001',
    customer_external_id: 'C001',
    legal_entity_code: 'Seller A',
    site_code: '',
    doc_type: 'INVOICE',
    doc_no: 'OLD-001',
    doc_date: '2026-09-30',
    due_date: '2026-10-14',
    currency: 'EUR',
    original_amount: '120.00',
    remaining_amount: '70.00',
    balance_as_of: '2026-11-01',
    instalments: '[]',
    legal_hold: 'false',
    ...overrides,
  };
}

const plan = (...records: Record<string, string>[]) =>
  planOpenItemRows(
    records.map((entry, index) => ({ rowNo: index + 2, record: entry })),
    MAPPING,
    CONTEXT,
  );

describe('planOpenItemRows', () => {
  it('reads a German export row like its canonical form (AUT-2967)', () => {
    const [german] = plan(
      record({
        doc_type: 'Rechnung',
        doc_date: '30.09.2026',
        due_date: '14.10.2026',
        original_amount: '1.234,56',
        remaining_amount: '1234,56',
        balance_as_of: '01.11.2026',
        instalments: '',
        legal_hold: '',
      }),
    );
    expect(german.errors).toEqual([]);
    expect(german.normalized).toMatchObject({
      item_type: 'INVOICE',
      doc_date: '2026-09-30',
      due_date: '2026-10-14',
      balance_as_of: '2026-11-01',
      original_amount: '1234.56',
      remaining_amount: '1234.56',
      instalments: [],
      legal_hold: false,
    });
  });

  it('rejects an ambiguous amount instead of guessing (AUT-2967)', () => {
    const [row] = plan(
      record({ original_amount: '1.234', remaining_amount: '1.234' }),
    );
    expect(row.action).toBe(ImportRowAction.ERROR);
    expect(row.errors.map((issue) => issue.field)).toEqual([
      'original_amount',
      'remaining_amount',
    ]);
  });

  it('creates a snapshot entry with signed amounts and the sample control sum', () => {
    const rows = plan(
      record(),
      record({
        external_id: 'OI002',
        doc_type: 'CREDIT_MEMO',
        doc_no: 'OLD-C01',
        due_date: '',
        original_amount: '-12.00',
        remaining_amount: '-12.00',
      }),
    );
    expect(rows.map((row) => row.action)).toEqual([
      ImportRowAction.CREATE,
      ImportRowAction.CREATE,
    ]);
    const items = rows.map((row) => row.normalized as NormalizedOpenItemRow);
    expect(items[0]).toMatchObject({
      customer_id: 'customer-1',
      legal_entity_id: 'entity-1',
      due_date: '2026-10-14',
      remaining_amount: '70.00',
    });
    expect(items[1].due_date).toBeNull();
  });

  it('accepts a zero remaining amount and a matching instalment plan', () => {
    const rows = plan(
      record({
        external_id: 'OI003',
        instalments:
          '[{"due_date":"2026-12-01","remaining_amount":"40.00"},{"due_date":"2027-01-01","remaining_amount":"30.00"}]',
      }),
      record({ external_id: 'OI004', remaining_amount: '0.00' }),
    );
    expect(rows.every((row) => row.errors.length === 0)).toBe(true);
  });

  it.each([
    [
      'unknown customer',
      { customer_external_id: 'C999' },
      'customer_external_id',
    ],
    ['unknown doc type', { doc_type: 'QUOTE' }, 'doc_type'],
    [
      'remaining beyond original',
      { remaining_amount: '130.00' },
      'remaining_amount',
    ],
    ['sign flipped', { remaining_amount: '-10.00' }, 'remaining_amount'],
    ['document after snapshot', { doc_date: '2026-11-02' }, 'doc_date'],
    [
      'snapshot after cutover',
      { balance_as_of: '2026-12-01' },
      'balance_as_of',
    ],
    ['bad currency', { currency: 'USD' }, 'currency'],
    ['bad hold flag', { legal_hold: 'yes' }, 'legal_hold'],
    [
      'instalments off the remaining amount',
      { instalments: '[{"due_date":"2026-12-01","remaining_amount":"10.00"}]' },
      'instalments',
    ],
    [
      'duplicate instalment day',
      {
        instalments:
          '[{"due_date":"2026-12-01","remaining_amount":"35.00"},{"due_date":"2026-12-01","remaining_amount":"35.00"}]',
      },
      'instalments',
    ],
  ])('blocks the row on %s', (_name, overrides, field) => {
    const [row] = plan(record(overrides));
    expect(row.action).toBe(ImportRowAction.ERROR);
    expect(row.errors.map((issue) => issue.field)).toContain(field);
  });

  it('blocks a duplicate external id and a second snapshot date', () => {
    const rows = plan(
      record(),
      record(),
      record({ external_id: 'OI009', balance_as_of: '2026-10-31' }),
    );
    expect(rows[0].action).toBe(ImportRowAction.CREATE);
    expect(rows[1].errors[0].code).toBe('IMPORT_DUPLICATE_EXTERNAL_ID_IN_FILE');
    expect(rows[2].errors[0].code).toBe('IMPORT_SNAPSHOT_DATE_MISMATCH');
  });

  it('falls back to the only legal entity and rejects an unknown one among several', () => {
    const [single] = plan(record({ legal_entity_code: 'SELLER_A' }));
    expect(single.action).toBe(ImportRowAction.CREATE);
    const [many] = planOpenItemRows(
      [{ rowNo: 2, record: record({ legal_entity_code: 'Other' }) }],
      MAPPING,
      {
        ...CONTEXT,
        legalEntities: [
          { id: 'entity-1', name: 'Seller A' },
          { id: 'entity-2', name: 'Seller B' },
        ],
      },
    );
    expect(many.errors[0].code).toBe('IMPORT_UNKNOWN_LEGAL_ENTITY');
  });

  it('blocks rows of a second legal entity in the same file', () => {
    const rows = planOpenItemRows(
      [
        { rowNo: 2, record: record() },
        {
          rowNo: 3,
          record: record({
            external_id: 'OI002',
            legal_entity_code: 'Seller B',
          }),
        },
      ],
      MAPPING,
      {
        ...CONTEXT,
        legalEntities: [
          { id: 'entity-1', name: 'Seller A' },
          { id: 'entity-2', name: 'Seller B' },
        ],
      },
    );
    expect(rows[0].action).toBe(ImportRowAction.CREATE);
    expect(rows[1].action).toBe(ImportRowAction.ERROR);
    expect(rows[1].errors[0].code).toBe('IMPORT_LEGAL_ENTITY_MISMATCH');
  });
});

describe('possible duplicate documents', () => {
  const warningRows = (...records: Record<string, string>[]) =>
    plan(...records).map((row) => row.warnings);
  const DUPLICATE = (row: string) =>
    expect.objectContaining({
      code: 'IMPORT_OPEN_ITEM_POSSIBLE_DUPLICATE',
      params: { row },
    }) as unknown;

  it('warns on every repeat and names the first row, keeping all rows importable', () => {
    const rows = plan(
      record(),
      record({ external_id: 'OI002' }),
      record({ external_id: 'OI003' }),
    );
    expect(rows.map((row) => row.action)).toEqual([
      ImportRowAction.CREATE,
      ImportRowAction.CREATE,
      ImportRowAction.CREATE,
    ]);
    expect(rows.map((row) => row.warnings)).toEqual([
      [],
      [DUPLICATE('2')],
      [DUPLICATE('2')],
    ]);
  });

  it.each([
    ['another remaining amount', { remaining_amount: '50.00' }],
    ['another original amount', { original_amount: '130.00' }],
    ['another due date', { due_date: '2026-10-31' }],
    [
      'other instalment dates',
      {
        instalments: '[{"due_date":"2026-12-01","remaining_amount":"70.00"}]',
      },
    ],
    ['another document type', { doc_type: 'REMINDER_FEE' }],
    ['another document number', { doc_no: 'OLD-002' }],
    ['another document date', { doc_date: '2026-09-29' }],
  ])('does not warn for %s', (_name, overrides) => {
    expect(
      warningRows(record(), record({ external_id: 'OI002', ...overrides })),
    ).toEqual([[], []]);
  });

  it('does not warn for the same document of another customer', () => {
    const rows = planOpenItemRows(
      [
        { rowNo: 2, record: record() },
        {
          rowNo: 3,
          record: record({
            external_id: 'OI002',
            customer_external_id: 'C002',
          }),
        },
      ],
      MAPPING,
      {
        ...CONTEXT,
        customerIdByExternalId: new Map([
          ['C001', 'customer-1'],
          ['C002', 'customer-2'],
        ]),
      },
    );
    expect(rows.map((row) => row.warnings)).toEqual([[], []]);
  });

  it('leaves a repeated external id as the error it already is', () => {
    const rows = plan(record(), record());
    expect(rows[1].action).toBe(ImportRowAction.ERROR);
    expect(rows[1].warnings).toEqual([]);
  });
});

describe('snapshot day checks', () => {
  const run = (balance: string, ctx: Partial<OpenItemPlanContext>) =>
    planOpenItemRows(
      [
        {
          rowNo: 2,
          record: record({
            balance_as_of: balance,
            doc_date: '2026-01-15',
          }),
        },
      ],
      MAPPING,
      { ...CONTEXT, cutoverDate: undefined, ...ctx },
    )[0];

  it('rejects a balance_as_of after today with its own code', () => {
    const row = run('2027-12-31', { today: '2026-12-20' });
    expect(row.action).toBe(ImportRowAction.ERROR);
    expect(row.errors.map((issue) => issue.code)).toContain(
      'IMPORT_SNAPSHOT_DATE_IN_FUTURE',
    );
  });

  it('accepts today itself', () => {
    expect(run('2026-12-20', { today: '2026-12-20' }).action).toBe(
      ImportRowAction.CREATE,
    );
  });

  it('warns and flags rows older than the current snapshot of the legal entity', () => {
    const row = run('2026-07-22', {
      currentAsOfByLegalEntity: new Map([['entity-1', '2026-12-18']]),
    });
    expect(row.action).toBe(ImportRowAction.CREATE);
    expect(row.warnings.map((issue) => issue.code)).toEqual([
      'IMPORT_SNAPSHOT_OLDER_THAN_CURRENT',
    ]);
    expect(row.normalized).toMatchObject({ current_as_of: '2026-12-18' });
  });

  it.each([
    ['the same day', '2026-12-18', 'entity-1'],
    ['a newer file', '2026-12-19', 'entity-1'],
    ['another legal entity', '2026-07-22', 'entity-2'],
  ])('does not warn for %s', (_name, balance, currentEntity) => {
    const row = run(balance, {
      currentAsOfByLegalEntity: new Map([[currentEntity, '2026-12-18']]),
    });
    expect(row.warnings).toEqual([]);
  });
});

describe('open item amounts and the column limit', () => {
  it.each(['99999999.99', '-99999999.99'])('accepts the limit %s', (amount) => {
    const [row] = plan(
      record({ original_amount: amount, remaining_amount: amount }),
    );
    expect(row.errors).toEqual([]);
    expect(row.action).toBe(ImportRowAction.CREATE);
  });

  it.each([
    '100000000.00',
    '-100000000.00',
    '999999999999.00',
    '100000000',
    '-100.000.000,00',
  ])('reports %s with field and reason on both amounts', (amount) => {
    const [row] = plan(
      record({ original_amount: amount, remaining_amount: amount }),
    );
    expect(row.action).toBe(ImportRowAction.ERROR);
    expect(row.errors.map(({ code, field }) => [code, field])).toEqual([
      ['IMPORT_AMOUNT_OUT_OF_RANGE', 'original_amount'],
      ['IMPORT_AMOUNT_OUT_OF_RANGE', 'remaining_amount'],
    ]);
  });
});

describe('viennaIsoDay as the open items today', () => {
  it('uses the Vienna calendar day across the UTC midnight', () => {
    expect(viennaIsoDay(new Date('2026-12-19T23:30:00.000Z'))).toBe(
      '2026-12-20',
    );
    expect(viennaIsoDay(new Date('2026-12-20T22:59:00.000Z'))).toBe(
      '2026-12-20',
    );
  });
});

describe('missing due date warning (AUT-2990)', () => {
  const codes = (overrides: Record<string, string>) =>
    plan(record({ due_date: '', ...overrides }))[0].warnings.map(
      (warning) => warning.code,
    );

  it('warns for an invoice without due date and keeps it importable', () => {
    const [row] = plan(record({ due_date: '' }));
    expect(row.action).toBe(ImportRowAction.CREATE);
    expect(row.warnings).toEqual([
      expect.objectContaining({
        code: 'IMPORT_OPEN_ITEM_NO_DUE_DATE',
        field: 'due_date',
      }),
    ]);
    expect(row.normalized).toMatchObject({ due_date: null });
  });

  it.each([
    [
      'a credit memo',
      {
        doc_type: 'CREDIT_MEMO',
        original_amount: '-12.00',
        remaining_amount: '-12.00',
      },
    ],
    [
      'a payment',
      {
        doc_type: 'PAYMENT',
        original_amount: '-12.00',
        remaining_amount: '-12.00',
      },
    ],
    ['a settled invoice', { remaining_amount: '0.00' }],
    [
      'an invoice with instalment dates',
      {
        instalments: '[{"due_date":"2026-10-14","remaining_amount":"70.00"}]',
      },
    ],
    ['an invoice with a due date', { due_date: '2026-10-14' }],
  ])('does not warn for %s', (_name, overrides) => {
    expect(codes(overrides)).toEqual([]);
  });
});
