import { describe, expect, it, jest } from '@jest/globals';
import { Prisma, PurchaseTaxCode } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import {
  buildVendorCreditNoteCandidate,
  loadVendorCreditNoteCandidates,
  type ExportVendorCreditNote,
} from './accounting-export-vendor-credit-notes.js';
import { buildRzlFibuImportLines } from './rzl-fibu-import.serializer.js';

const D = (value: string) => new Prisma.Decimal(value);
const DATEV = allocationRulesForProfile(null, {
  purchaseExpenseAccount: '3400',
});
const RZL = allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
  purchaseExpenseAccount: '3400',
  rzl: { firmNumber: '1', steuercodes: { vat20: '1' } },
});

function credit(
  overrides: Partial<ExportVendorCreditNote> = {},
): ExportVendorCreditNote {
  return {
    id: 'vc-1',
    credit_number: 'GS-55',
    credit_date: new Date('2026-03-10T00:00:00.000Z'),
    posting_date: null,
    total_amount: D('119.00'),
    tax_rate: D('19'),
    tax_code: PurchaseTaxCode.DOMESTIC,
    export_tax_rate: null,
    legal_entity_id: 'le-1',
    vendor: { id: 'v-1', name: 'Teile GmbH', account_number: '70001' },
    cost_type: null,
    cost_type_chosen: false,
    return_credits: [],
    purchase_invoice: null,
    ...overrides,
  };
}

describe('supplier credit notes in the accounting export (AUT-2779)', () => {
  it('keeps the credit date in the file and carries its own posting day (AUT-4613)', () => {
    const late = credit({
      posting_date: new Date('2026-04-01T00:00:00.000Z'),
    });
    const candidate = buildVendorCreditNoteCandidate(late, ['le-1'], DATEV);

    expect(candidate).toMatchObject({
      date: '2026-03-10',
      periodDate: '2026-04-01',
    });
    expect(candidate.rows[0]).toMatchObject({
      documentDate: '2026-03-10',
      postingDate: '2026-04-01',
    });
  });

  it('selects a credit by its posting day, without one by its date (AUT-4613)', async () => {
    const findMany = jest.fn<(args: unknown) => Promise<unknown[]>>(
      async () => [],
    );
    const prisma = {
      vendorCreditNote: { findMany },
      legalEntity: { findMany: jest.fn(async () => []) },
    } as unknown as PrismaService;

    await loadVendorCreditNoteCandidates(
      prisma,
      'tenant-1',
      'le-1',
      new Date('2026-04-01T00:00:00.000Z'),
      new Date('2026-04-30T00:00:00.000Z'),
      DATEV,
    );

    const april = {
      gte: new Date('2026-04-01T00:00:00.000Z'),
      lt: new Date('2026-05-01T00:00:00.000Z'),
    };
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: {
            OR: [
              { posting_date: april },
              { posting_date: null, credit_date: april },
            ],
          },
        }),
      }),
    );
  });

  it('books its own row on the opposite side with the input tax key of the rate', () => {
    const candidate = buildVendorCreditNoteCandidate(credit(), ['le-1'], DATEV);

    expect(candidate.kind).toBe('VENDOR_CREDIT_NOTE');
    expect(candidate.grossTotal).toBe('119.00');
    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows).toEqual([
      expect.objectContaining({
        documentKind: 'VENDOR_CREDIT_NOTE',
        documentNumber: 'GS-55',
        // Bills book H; a supplier credit note books S.
        polarity: 'S',
        net: '100.00',
        tax: '19.00',
        gross: '119.00',
        buKey: '9',
        debtorAccount: '70001',
        revenueAccount: '3400',
        bookingText: 'GS GS-55',
      }),
    ]);
  });

  it.each([
    [PurchaseTaxCode.INTRA_COMMUNITY, 19],
    [PurchaseTaxCode.INTRA_COMMUNITY, 7],
    [PurchaseTaxCode.REVERSE_CHARGE, 19],
    [PurchaseTaxCode.REVERSE_CHARGE, 7],
  ])(
    'keys a %s credit at %i % like a bill line with that reference rate',
    (taxCode, rate) => {
      const note = credit({
        tax_code: taxCode,
        tax_rate: D('0'),
        export_tax_rate: D(String(rate)),
      });
      const [row] = buildVendorCreditNoteCandidate(note, ['le-1'], DATEV).rows;
      const [assumed] = buildVendorCreditNoteCandidate(
        { ...note, export_tax_rate: null },
        ['le-1'],
        DATEV,
      ).rows;

      // 19 % is what an unset rate falls back to; 7 % must change the key.
      expect(row.buKey === assumed.buKey).toBe(rate === 19);
    },
  );

  it('writes an RZL row that reduces the referenced bill', () => {
    const [row] = buildVendorCreditNoteCandidate(
      credit({
        tax_rate: D('20'),
        total_amount: D('120.00'),
        purchase_invoice: { vendor_invoice_number: 'LR-9', lines: [] },
      }),
      ['le-1'],
      RZL,
    ).rows;

    const [creditor, expense] = buildRzlFibuImportLines([row], {
      vat20: '1',
    });

    // Belegkreis ER, the creditor is debited, the open item is the bill's (LR-9).
    expect(creditor).toEqual(
      expect.arrayContaining(['ER', '120,00', 'GS-55', '9']),
    );
    expect(expense).toEqual(expect.arrayContaining(['-20,00', '100,00']));
  });

  it('opens its own item in RZL when no bill is referenced', () => {
    const [row] = buildVendorCreditNoteCandidate(
      credit({ tax_rate: D('20'), total_amount: D('120.00') }),
      ['le-1'],
      RZL,
    ).rows;

    const [creditor] = buildRzlFibuImportLines([row], { vat20: '1' });

    // Column 3 is the OP number: the credit's own (GS-55).
    expect(creditor[2]).toBe('55');
  });

  it('is blocked, not dropped, when the supplier has no creditor account', () => {
    const candidate = buildVendorCreditNoteCandidate(
      credit({
        vendor: { id: 'v-1', name: 'Teile GmbH', account_number: null },
      }),
      ['le-1'],
      DATEV,
    );

    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers).toEqual([
      expect.objectContaining({
        code: 'MISSING_CREDITOR_ACCOUNT',
        documentKind: 'VENDOR_CREDIT_NOTE',
      }),
    ]);
  });
});
