import { describe, expect, it, vi } from 'vitest';
import {
  deliveredIds,
  loadDeliveredKeys,
  markDelivered,
  toCounterBooking,
} from './accounting-export-delivery.js';
import { buildBmdNtcsBookingFields } from './bmd-ntcs-import.serializer.js';
import { buildRzlFibuImportLines } from './rzl-fibu-import.serializer.js';
import type {
  AccountingExportBookingRow,
  AccountingExportCandidate,
} from './accounting-export.types.js';

const steuercodes = { vat20: '20', vat13: '13', vat10: '10' };

const row: AccountingExportBookingRow = {
  documentId: 'inv-1',
  documentKind: 'INVOICE',
  documentNumber: 'RE-1',
  documentDate: '2026-03-10',
  lineId: 'line-1',
  polarity: 'S',
  net: '100.00',
  tax: '20.00',
  taxRate: '20.00',
  gross: '120.00',
  debtorAccount: '20000',
  revenueAccount: '4000',
  buKey: null,
  bookingText: 'RE-1 Max Muster',
};

const candidate: AccountingExportCandidate = {
  id: 'inv-1',
  kind: 'INVOICE',
  number: 'RE-1',
  date: '2026-03-10',
  siteId: 'site-1',
  snapshotHash: 'hash',
  grossTotal: '120.00',
  rows: [row],
  blockers: [],
};

describe('accounting export delivery (AUT-4672)', () => {
  it('reads the delivered keys of the runs that were not taken back', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        document_manifest: [
          { id: 'inv-1', kind: 'INVOICE' },
          { id: 'inv-2:reversal', kind: 'INVOICE' },
        ],
      },
    ]);

    const delivered = await loadDeliveredKeys(
      { accountingExport: { findMany } } as never,
      'tenant',
      'entity',
    );

    expect([...delivered]).toEqual(['INVOICE:inv-1', 'INVOICE:inv-2:reversal']);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant',
          legal_entity_id: 'entity',
          withdrawn_at: null,
        },
      }),
    );
    expect(deliveredIds(delivered, 'INVOICE')).toEqual(['inv-1']);
    expect(markDelivered([candidate], delivered)[0].alreadyExported).toBe(true);
    expect(
      markDelivered([candidate], new Set())[0].alreadyExported,
    ).toBeFalsy();
  });

  it('counters a delivered invoice on the opposite side with the same amount', () => {
    const counter = toCounterBooking(candidate);

    expect(counter).toMatchObject({
      id: 'inv-1:reversal',
      grossTotal: '-120.00',
      bookedGross: '-120.00',
    });
    expect(counter.rows[0]).toMatchObject({
      documentId: 'inv-1:reversal',
      documentKind: 'CREDIT_NOTE',
      originalInvoiceNumber: 'RE-1',
      polarity: 'H',
      gross: '120.00',
      bookingText: 'Storno RE-1 Max Muster',
    });
  });

  it('is written by the RZL and BMD formats like any credit', () => {
    const [counterRow] = toCounterBooking(candidate).rows;

    // Debtor line in Haben, counter line in Soll with the tax taken back.
    const [debtor, revenue] = buildRzlFibuImportLines(
      [counterRow],
      steuercodes,
    );
    expect([debtor[6], debtor[7]]).toEqual(['0,00', '120,00']);
    expect([revenue[6], revenue[7], revenue[8]]).toEqual([
      '100,00',
      '0,00',
      '-20,00',
    ]);
    expect(buildBmdNtcsBookingFields(counterRow, steuercodes)).toEqual(
      expect.arrayContaining(['H']),
    );
  });
});
