import { describe, expect, it } from 'vitest';
import { InvoiceLineKind, InvoiceTaxMode, Prisma } from '@prisma/client';
import { allocateCreditLineAmounts } from '../credit-notes/credit-note-allocation.js';
import {
  applyOriginalLineSigns,
  buildCreditNoteLineSnapshot,
  buildCreditNoteSnapshot,
  extractOriginalLineSnapshots,
} from '../credit-notes/credit-note-snapshot.js';
import { altteilVatText } from './core-lines.js';
import { buildInvoiceSnapshotV2 } from './invoice-snapshot-v2.js';

const d = (value: string | number) => new Prisma.Decimal(value);
const date = new Date('2026-09-21T10:00:00Z');

function allocation(
  id: string,
  unitPrice: string,
  extra: { lineKind: InvoiceLineKind; coreValueNet?: Prisma.Decimal },
) {
  return {
    id,
    description:
      extra.lineKind === InvoiceLineKind.ALTTEIL_VAT
        ? altteilVatText(d(50), d(500))
        : id,
    quantity: d(1),
    unitPrice: d(unitPrice),
    taxRate: d(19),
    lineDiscountType: null,
    lineDiscountValue: null,
    revenueGroupName: null,
    accountingAllocation: null as never,
    ...extra,
  };
}

const lines = [
  allocation('part', '400.00', { lineKind: InvoiceLineKind.PART_EXCHANGE }),
  allocation('core', '50.00', { lineKind: InvoiceLineKind.CORE_CHARGE }),
  allocation('altteil', '0.00', {
    lineKind: InvoiceLineKind.ALTTEIL_VAT,
    coreValueNet: d(50),
  }),
];

const snapshot = (taxMode: InvoiceTaxMode = InvoiceTaxMode.STANDARD) =>
  buildInvoiceSnapshotV2({
    invoice: {
      tax_mode: taxMode,
      date,
      due_date: date,
      supply_date_from: date,
      supply_date_to: date,
      global_discount_type: null,
      global_discount_value: null,
      total_gross: d('545.00'),
      notes: null,
      items: [],
      vehicle: null,
      customer: {
        type: 'PRIVATE',
        first_name: 'A',
        last_name: 'B',
        payment_terms_days: 14,
      },
    } as never,
    seller: { name: 'Werkstatt', country_iso: 'DE' } as never,
    siteId: 'site-1',
    legalEntityId: 'le-1',
    lineAllocations: lines,
    committedAt: date,
    timeZone: 'Europe/Berlin',
  });

/** Credits whole lines of the snapshot, as the credit note service does. */
function credit(ids: string[], isFullCredit: boolean) {
  const original = snapshot();
  const lineSnapshots = extractOriginalLineSnapshots(original)
    .filter((line) => ids.includes(line.id))
    .map((line) => {
      const item = original.items.find((entry) => entry.id === line.id)!;
      const amounts = allocateCreditLineAmounts({
        original: line,
        creditQuantity: d(1),
        priorCredits: [],
      });
      return buildCreditNoteLineSnapshot({
        originalItemId: line.id,
        originalSnapshotItem: item,
        ...applyOriginalLineSigns(item, amounts),
      });
    });
  return buildCreditNoteSnapshot({
    originalSnapshot: original,
    originalInvoiceId: 'invoice-1',
    originalInvoiceNumber: 'RE-1',
    originalInvoiceDate: date,
    reason: 'Korrektur',
    creditDate: date,
    isFullCredit,
    lineSnapshots,
    committedAt: date,
  });
}

describe('AUT-644 snapshot and credit notes', () => {
  it('freezes part, core charge and Altteil line with their kinds, core tax and totals', () => {
    const result = snapshot();

    expect(result.items.map((item) => [item.line_kind, item.tax])).toEqual([
      ['PART_EXCHANGE', '76.00'],
      ['CORE_CHARGE', '9.50'],
      ['ALTTEIL_VAT', '9.50'],
    ]);
    expect(result.items[2].core_value_net).toBe('50.00');
    expect(result.tax_breakdown).toEqual([
      expect.objectContaining({
        net: '450.00',
        tax: '95.00',
        core_tax: '9.50',
      }),
    ]);
    expect([result.total_net, result.total_tax, result.total_gross]).toEqual([
      '450.00',
      '95.00',
      '545.00',
    ]);
  });

  it('refuses the same lines on a margin-scheme invoice', () => {
    expect(() => snapshot(InvoiceTaxMode.MARGIN_SCHEME)).toThrow(
      'A margin-scheme invoice cannot carry',
    );
  });

  it('credits the Altteil VAT in full', () => {
    const note = credit(['part', 'core', 'altteil'], true);

    expect([note.total_net, note.total_tax, note.total_gross]).toEqual([
      '450.00',
      '95.00',
      '545.00',
    ]);
    expect(note.tax_breakdown[0].core_tax).toBe('9.50');
  });

  it('keeps the Altteil VAT out of a partial credit of the deposit', () => {
    const note = credit(['core'], false);

    expect([note.total_net, note.total_tax]).toEqual(['50.00', '9.50']);
    expect(note.tax_breakdown[0].core_tax).toBeUndefined();
  });

  it('credits only the Altteil VAT in a partial credit of that line', () => {
    const note = credit(['altteil'], false);

    expect([note.total_net, note.total_tax, note.total_gross]).toEqual([
      '0.00',
      '9.50',
      '9.50',
    ]);
    expect(note.items[0].core_value_net).toBe('50.00');
  });
});
