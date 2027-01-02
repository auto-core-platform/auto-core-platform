import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import type { DryRunRowResult, ImportJobTotals } from './import.types.js';
import { addDocumentTotals } from './legacy-document-import.totals.js';

const empty: ImportJobTotals = {
  rows: 0,
  create: 0,
  update: 0,
  skip: 0,
  error: 0,
};

function docRow(
  docType: string,
  docDate: string,
  amounts: { net: string; vat: string; gross: string },
  action: ImportRowAction = ImportRowAction.CREATE,
): DryRunRowResult {
  return {
    row_no: 1,
    external_id: 'X',
    action,
    entity_id: null,
    errors: [],
    warnings: [],
    normalized: {
      record_kind: 'DOCUMENT',
      doc_type: docType,
      doc_date: docDate,
      net_total: amounts.net,
      vat_total: amounts.vat,
      gross_total: amounts.gross,
    },
  };
}

const sale = { net: '100.00', vat: '20.00', gross: '120.00' };

describe('addDocumentTotals', () => {
  it('sums invoices and credit memos per year-month and type and ignores other rows', () => {
    const totals = addDocumentTotals(
      empty,
      [
        docRow('INVOICE', '2019-09-30', sale),
        docRow('INVOICE', '2019-09-01', sale),
        docRow('CREDIT_MEMO', '2019-09-15', sale),
        docRow('INVOICE', '2019-10-02', sale),
        docRow('SERVICE_ORDER', '2019-09-02', sale),
        docRow('INVOICE', '2019-09-03', sale, ImportRowAction.ERROR),
      ],
      null,
    );
    expect(
      totals.document_totals?.map((b) => [
        b.year_month,
        b.doc_type,
        b.row_count,
        b.gross,
        b.control,
      ]),
    ).toEqual([
      ['2019-09', 'CREDIT_MEMO', 1, '120.00', null],
      ['2019-09', 'INVOICE', 2, '240.00', null],
      ['2019-10', 'INVOICE', 1, '120.00', null],
    ]);
  });

  it('accumulates across pages and shows the signed difference to the control sum', () => {
    const control = [
      {
        year_month: '2019-09',
        doc_type: 'INVOICE' as const,
        row_count: 3,
        net: '300.00',
        vat: '60.00',
        gross: '360.00',
      },
    ];
    const first = addDocumentTotals(
      empty,
      [docRow('INVOICE', '2019-09-30', sale)],
      control,
    );
    const second = addDocumentTotals(
      first,
      [docRow('INVOICE', '2019-09-01', sale)],
      control,
    );
    expect(second.document_totals).toEqual([
      {
        year_month: '2019-09',
        doc_type: 'INVOICE',
        row_count: 2,
        net: '200.00',
        vat: '40.00',
        gross: '240.00',
        control: { row_count: 3, net: '300.00', vat: '60.00', gross: '360.00' },
        difference: {
          row_count: -1,
          net: '-100.00',
          vat: '-20.00',
          gross: '-120.00',
        },
      },
    ]);
  });

  it('sums negative documents and matches a negative control sum (AUT-4310)', () => {
    const totals = addDocumentTotals(
      empty,
      [
        docRow('INVOICE', '2019-09-30', sale),
        docRow('INVOICE', '2019-09-01', {
          net: '-250.00',
          vat: '-50.00',
          gross: '-300.00',
        }),
      ],
      [
        {
          year_month: '2019-09',
          doc_type: 'INVOICE',
          row_count: 2,
          net: '-150.00',
          vat: '-30.00',
          gross: '-180.00',
        },
      ],
    );
    expect(totals.document_totals?.[0]).toMatchObject({
      net: '-150.00',
      vat: '-30.00',
      gross: '-180.00',
      difference: { row_count: 0, net: '0.00', vat: '0.00', gross: '0.00' },
    });
  });

  it('reports a control bucket without any file row with zero totals', () => {
    const totals = addDocumentTotals(
      empty,
      [],
      [
        {
          year_month: '2019-11',
          doc_type: 'CREDIT_MEMO',
          row_count: 1,
          net: '10.00',
          vat: '2.00',
          gross: '12.00',
        },
      ],
    );
    expect(totals.document_totals?.[0]).toMatchObject({
      year_month: '2019-11',
      row_count: 0,
      gross: '0.00',
      difference: { row_count: -1, gross: '-12.00' },
    });
  });
});
