import { describe, expect, it } from 'vitest';
import {
  hashSourceRow,
  normalizeLegacyDocumentRow,
  normalizeLegacyLineRow,
} from './legacy-document-import.logic.js';
import {
  LEGACY_DOC_MAPPING,
  LEGACY_LINE_MAPPING,
  legacyDocRecord,
  legacyLineRecord,
} from './legacy-document-import.fixture.js';

const doc = (o: Record<string, string> = {}, cutoverDate?: string) =>
  normalizeLegacyDocumentRow(legacyDocRecord(o), LEGACY_DOC_MAPPING, {
    cutoverDate,
  });
const line = (o: Record<string, string> = {}) =>
  normalizeLegacyLineRow(legacyLineRecord(o), LEGACY_LINE_MAPPING);
const fields = (r: { issues: { field?: string }[] }) =>
  r.issues.map((i) => i.field);

describe('legacy document normalization', () => {
  it('hashes the source row deterministically and verifiably', () => {
    const row = doc().row!;
    expect(row.payload_sha256).toBe(hashSourceRow(row.source_row));
    expect(row.payload_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(doc({ doc_no: 'OLD-002' }).row?.payload_sha256).not.toBe(
      row.payload_sha256,
    );
  });

  it('hashes every source column, independent of the mapping order', () => {
    const reordered = Object.fromEntries(
      Object.entries(LEGACY_DOC_MAPPING).reverse(),
    );
    const record = legacyDocRecord();
    const same = normalizeLegacyDocumentRow(record, reordered, {}).row;
    expect(same?.payload_sha256).toBe(doc().row?.payload_sha256);
    const extra = normalizeLegacyDocumentRow(
      { ...record, unmapped_note: 'changed' },
      LEGACY_DOC_MAPPING,
      {},
    ).row;
    expect(extra?.payload_sha256).not.toBe(doc().row?.payload_sha256);
  });

  it('keeps original number and date and the opaque references', () => {
    const row = doc({ doc_no: '000123' }).row!;
    expect(row.doc_no).toBe('000123');
    expect(row.doc_date).toBe('2026-09-30');
    expect(row.customer_external_id).toBe('C001');
    expect(row.legal_hold).toBe(false);
  });

  it.each([
    [{ doc_date: '' }, 'doc_date'],
    [{ doc_date: '2026-13-40' }, 'doc_date'],
    [{ doc_type: 'OPEN_ITEM' }, 'doc_type'],
    [{ currency: 'USD' }, 'currency'],
    [{ gross_total: '121.00' }, 'gross_total'],
    [{ vat_breakdown: '[]' }, 'vat_breakdown'],
    [{ vat_breakdown: 'not json' }, 'vat_breakdown'],
    [{ legal_hold: 'maybe' }, 'legal_hold'],
    [{ mileage: '-5' }, 'mileage'],
    [{ detail_level: 'SUMMARY', summary_text: '' }, 'summary_text'],
    [{ doc_no: '' }, 'doc_no'],
  ])('rejects %j', (override, field) => {
    const result = doc(override);
    expect(result.row).toBeNull();
    expect(fields(result)).toContain(field);
  });

  it('rejects a document dated after the cutover date', () => {
    expect(fields(doc({}, '2026-09-29'))).toContain('doc_date');
    expect(doc({}, '2026-09-30').row).not.toBeNull();
  });

  it('accepts a zero history summary without buckets', () => {
    const result = doc({
      doc_type: 'VEHICLE_HISTORY_SUMMARY',
      detail_level: 'SUMMARY',
      summary_text: 'Oil service',
      net_total: '0.00',
      vat_total: '0.00',
      gross_total: '0.00',
      vat_breakdown: '[]',
    });
    expect(result.issues).toEqual([]);
  });

  it('rejects a history summary with amounts', () => {
    expect(
      doc({
        doc_type: 'VEHICLE_HISTORY_SUMMARY',
        detail_level: 'SUMMARY',
        summary_text: 'x',
      }).row,
    ).toBeNull();
  });
});

describe('negative legacy totals (AUT-4310)', () => {
  const bucket = (net: string, vat: string, gross: string) =>
    JSON.stringify([
      {
        tax_code: 'VAT20',
        vat_rate: '20.00',
        vat_note: null,
        net,
        vat,
        gross,
      },
    ]);
  const negative = {
    net_total: '-100.00',
    vat_total: '-20.00',
    gross_total: '-120.00',
    vat_breakdown: bucket('-100.00', '-20.00', '-120.00'),
  };

  it.each([
    'INVOICE',
    'CREDIT_MEMO',
    'SERVICE_ORDER',
    'QUOTE',
    'WARRANTY_CLAIM',
    'SERVICE_CONTRACT',
    'TYRE_ORDER',
  ])('keeps the exact negative amounts of a %s', (doc_type) => {
    const result = doc({ doc_type, ...negative });
    expect(result.issues).toEqual([]);
    expect(result.row).toMatchObject({
      net_total: '-100.00',
      vat_total: '-20.00',
      gross_total: '-120.00',
    });
  });

  it.each([
    ['-100.00', '20.00', '-80.00'],
    ['100.00', '-20.00', '80.00'],
    ['10.00', '-20.00', '-10.00'],
  ])('accepts mixed signs %s + %s = %s', (net, vat, gross) => {
    const result = doc({
      net_total: net,
      vat_total: vat,
      gross_total: gross,
      vat_breakdown: bucket(net, vat, gross),
    });
    expect(result.issues).toEqual([]);
  });

  it('rejects a negative gross that is not net + VAT', () => {
    expect(fields(doc({ ...negative, gross_total: '-121.00' }))).toContain(
      'gross_total',
    );
  });

  it('rejects a VAT breakdown that does not sum to the negative totals', () => {
    const vat_breakdown = bucket('100.00', '20.00', '120.00');
    expect(fields(doc({ ...negative, vat_breakdown }))).toContain(
      'vat_breakdown',
    );
  });

  it('rejects a history summary with negative amounts', () => {
    expect(
      fields(
        doc({
          ...negative,
          doc_type: 'VEHICLE_HISTORY_SUMMARY',
          detail_level: 'SUMMARY',
          summary_text: 'x',
        }),
      ),
    ).toContain('net_total');
  });
});

describe('legacy amounts and the column limit', () => {
  const header = (amount: string) => ({
    net_total: amount,
    vat_total: '0.00',
    gross_total: amount,
    vat_breakdown: JSON.stringify([
      {
        tax_code: 'VAT0',
        vat_rate: '0.00',
        vat_note: null,
        net: amount,
        vat: '0.00',
        gross: amount,
      },
    ]),
  });
  const lineAmounts = (amount: string) => ({
    quantity: amount.startsWith('-') ? '-1.000' : '1.000',
    unit_price: amount,
    net: amount,
    vat: '0.00',
    gross: amount,
  });
  const outOfRange = (r: { issues: { code: string; field?: string }[] }) =>
    r.issues
      .filter((i) => i.code === 'IMPORT_AMOUNT_OUT_OF_RANGE')
      .map((i) => i.field);

  it('accepts the header limit 99999999.99', () => {
    expect(doc(header('99999999.99')).issues).toEqual([]);
  });

  it.each(['100000000.00', '-100000000.00', '999999999999.00'])(
    'reports header totals of %s with their field',
    (amount) => {
      expect(outOfRange(doc(header(amount)))).toEqual([
        'net_total',
        'gross_total',
      ]);
    },
  );

  it.each(['99999999.99', '-99999999.99'])(
    'accepts the line limit %s',
    (amount) => {
      expect(line(lineAmounts(amount)).issues).toEqual([]);
    },
  );

  it.each(['100000000.00', '-100000000.00'])(
    'reports line amounts of %s with their field',
    (amount) => {
      expect(outOfRange(line(lineAmounts(amount)))).toEqual([
        'unit_price',
        'net',
        'gross',
      ]);
    },
  );
});

describe('legacy line normalization', () => {
  it('maps a known cost bearer and keeps the label', () => {
    const row = line().row!;
    expect(row.cost_bearer).toBe('CUSTOMER');
    expect(line({ cost_bearer_label: 'Kulanz' }).row).toMatchObject({
      cost_bearer: null,
      cost_bearer_label: 'Kulanz',
    });
  });

  it('accepts signed return lines and rejects mixed signs', () => {
    expect(
      line({
        quantity: '-1.000',
        net: '-100.00',
        vat: '-20.00',
        gross: '-120.00',
      }).issues,
    ).toEqual([]);
    expect(fields(line({ quantity: '-1.000' }))).toContain('net');
  });

  it('requires zero amounts on TEXT lines', () => {
    const text = {
      line_type: 'TEXT',
      quantity: '0.000',
      unit_price: '0.00',
      net: '0.00',
      vat: '0.00',
      gross: '0.00',
      vat_rate: '0.00',
    };
    expect(line(text).issues).toEqual([]);
    expect(line({ ...text, net: '1.00', gross: '1.00' }).row).toBeNull();
  });

  it.each([
    [{ line_no: '0' }, 'line_no'],
    [{ gross: '119.00' }, 'gross'],
    [{ quantity: '1' }, 'quantity'],
    [{ quantity: '0.000' }, 'quantity'],
    [{ quantity: '10000000.000' }, 'quantity'],
    [{ line_type: 'OTHER' }, 'line_type'],
    [{ vat_rate: '120.00' }, 'vat_rate'],
  ])('rejects %j', (override, field) => {
    expect(fields(line(override))).toContain(field);
  });
});

describe('legacy document due date (AUT-4370)', () => {
  const withColumn = (overrides: Record<string, string>) =>
    normalizeLegacyDocumentRow(
      legacyDocRecord(overrides),
      { ...LEGACY_DOC_MAPPING, due_date: 'due_date' },
      {},
    );

  it.each(['INVOICE', 'CREDIT_MEMO'])('takes the due date of %s', (type) => {
    const result = withColumn({ doc_type: type, due_date: '2026-10-14' });
    expect(result.issues).toEqual([]);
    expect(result.row?.due_date).toBe('2026-10-14');
  });

  it('leaves an empty cell and a file without the column without a date', () => {
    expect(withColumn({ due_date: '' }).row?.due_date).toBeNull();
    const without = doc();
    expect(without.issues).toEqual([]);
    expect(without.row?.due_date).toBeNull();
  });

  it.each(['14.10.2026', '2026-02-30', 'soon'])(
    'rejects %s, which is not a date',
    (due_date) => {
      expect(fields(withColumn({ due_date }))).toEqual(['due_date']);
    },
  );

  it('rejects a due date on a document that is no invoice or credit memo', () => {
    expect(
      fields(withColumn({ doc_type: 'QUOTE', due_date: '2026-10-14' })),
    ).toEqual(['due_date']);
    expect(withColumn({ doc_type: 'QUOTE', due_date: '' }).issues).toEqual([]);
  });
});

describe('legacy document corrected invoice number (AUT-4371)', () => {
  const withColumn = (overrides: Record<string, string>) =>
    normalizeLegacyDocumentRow(
      legacyDocRecord(overrides),
      { ...LEGACY_DOC_MAPPING, corrected_doc_no: 'corrected_doc_no' },
      {},
    );

  it('takes the number on a credit memo and leaves it empty without the column', () => {
    expect(
      withColumn({ doc_type: 'CREDIT_MEMO', corrected_doc_no: '007' }).row
        ?.corrected_doc_no,
    ).toBe('007');
    expect(doc().row?.corrected_doc_no).toBeNull();
  });

  it('rejects the number on another document type', () => {
    expect(fields(withColumn({ corrected_doc_no: '007' }))).toEqual([
      'corrected_doc_no',
    ]);
  });
});
