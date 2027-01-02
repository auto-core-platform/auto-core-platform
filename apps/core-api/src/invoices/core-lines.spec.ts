import { describe, expect, it } from 'vitest';
import { InvoiceLineKind, LegalEntityCountry, Prisma } from '@prisma/client';
import { altteilVatText, withAltteilVatLines } from './core-lines.js';
import {
  assertNoCoreLinesOnMarginScheme,
  computeStandardInvoiceTotals,
  type InvoiceBilledLineInput,
} from './invoice-snapshot-v2.js';
import {
  buildDraftInvoiceItems,
  calculateInvoiceTotals,
  type DraftInvoiceLineItemInput,
} from './invoice-creation.helpers.js';

const d = (value: string | number) => new Prisma.Decimal(value);

const exchangePart = (overrides: Record<string, unknown> = {}) => ({
  id: 'part-1',
  line_kind: InvoiceLineKind.PART_EXCHANGE,
  quantity: d(1),
  unit_price: d('400.00'),
  tax_rate: d(19),
  catalog_item: { retail_price: d('500.00') },
  ...overrides,
});

const DE = { country: LegalEntityCountry.DE, flatRateFarmer: false };

const altteilLines = (lines: ReturnType<typeof withAltteilVatLines>) =>
  lines.filter((line) => line.line_kind === InvoiceLineKind.ALTTEIL_VAT);

describe('AUT-644 withAltteilVatLines', () => {
  it('DE: takes 10 % of the undiscounted list price and prints the exact wording', () => {
    const [, altteil] = withAltteilVatLines([exchangePart()], DE);

    expect(altteil).toMatchObject({
      line_kind: InvoiceLineKind.ALTTEIL_VAT,
      linked_line_id: 'part-1',
      description:
        'zzgl. Umsatzsteuer 19 % auf den Wert des Altteils von EUR 50,00 (10 % von EUR 500,00)',
    });
    expect(altteil.unit_price?.toString()).toBe('0');
    expect(altteil).toHaveProperty('core_value_net', d(50));
  });

  it('DE: an entered core value replaces the 10 % rule', () => {
    const [, altteil] = withAltteilVatLines(
      [exchangePart({ core_value_net: d('80.00') })],
      DE,
    );

    expect(altteil).toHaveProperty('core_value_net', d(80));
    expect(altteil).toHaveProperty(
      'description',
      'zzgl. Umsatzsteuer 19 % auf den Wert des Altteils von EUR 80,00',
    );
  });

  it('taxes an entered value once, on the Altteil line only', () => {
    const lines = withAltteilVatLines(
      [exchangePart({ type: 'PART', core_value_net: d('80.00') })],
      DE,
    );
    const totals = calculateInvoiceTotals(lines);

    expect(lines[0]).toHaveProperty('core_value_net', null);
    expect(totals.totalNet.toFixed(2)).toBe('400.00');
    expect(totals.totalTax.toFixed(2)).toBe('91.20');
  });

  it('does not tax a stored value for a § 24 payer', () => {
    const lines = withAltteilVatLines(
      [exchangePart({ type: 'PART', core_value_net: d('80.00') })],
      { ...DE, flatRateFarmer: true },
    );

    expect(calculateInvoiceTotals(lines).totalTax.toFixed(2)).toBe('76.00');
  });

  it('groups thousands the German way', () => {
    expect(altteilVatText(d('1234.5'), d('12345'))).toContain(
      'EUR 1.234,50 (10 % von EUR 12.345,00)',
    );
  });

  it('AT never gets an Altteil VAT line', () => {
    const lines = withAltteilVatLines([exchangePart({ tax_rate: d(20) })], {
      country: LegalEntityCountry.AT,
      flatRateFarmer: false,
    });

    expect(altteilLines(lines)).toHaveLength(0);
    expect(lines).toHaveLength(1);
  });

  it('DE § 24 flat-rate farmer: no automatic line', () => {
    const lines = withAltteilVatLines([exchangePart()], {
      ...DE,
      flatRateFarmer: true,
    });

    expect(altteilLines(lines)).toHaveLength(0);
  });

  it('leaves ordinary parts and VAT-free lines alone', () => {
    const lines = withAltteilVatLines(
      [
        exchangePart({ line_kind: null }),
        exchangePart({ id: 'part-2', tax_rate: d(0) }),
      ],
      DE,
    );

    expect(altteilLines(lines)).toHaveLength(0);
  });
});

describe('AUT-644 totals and margin scheme', () => {
  const billed = (
    overrides: Partial<InvoiceBilledLineInput>,
  ): InvoiceBilledLineInput => ({
    id: 'line',
    quantity: d(1),
    unitPrice: d('400.00'),
    taxRate: d(19),
    lineDiscountType: null,
    lineDiscountValue: null,
    ...overrides,
  });

  it('adds only the tax of the core value: net unchanged, gross + tax', () => {
    const totals = computeStandardInvoiceTotals([
      billed({ id: 'part' }),
      billed({ id: 'altteil', unitPrice: d(0), coreValueNet: d('50.00') }),
    ]);

    expect(totals.totalNet.toFixed(2)).toBe('400.00');
    expect(totals.totalTax.toFixed(2)).toBe('85.50');
    expect(totals.totalGross.toFixed(2)).toBe('485.50');
  });

  it('rejects core and Altteil VAT lines on a margin-scheme invoice', () => {
    for (const lineKind of [
      InvoiceLineKind.CORE_CHARGE,
      InvoiceLineKind.CORE_REFUND,
      InvoiceLineKind.BATTERY_DEPOSIT,
      InvoiceLineKind.ALTTEIL_VAT,
      InvoiceLineKind.CORE_VALUE_AT,
    ]) {
      expect(() => assertNoCoreLinesOnMarginScheme([{ lineKind }])).toThrow(
        'A margin-scheme invoice cannot carry',
      );
    }
    expect(() =>
      assertNoCoreLinesOnMarginScheme([
        { lineKind: InvoiceLineKind.PART_EXCHANGE },
        {},
      ]),
    ).not.toThrow();
  });
});

describe('AUT-644 draft invoice items', () => {
  it('points core lines at the invoice item of their part', () => {
    const lines = withAltteilVatLines(
      [exchangePart({ type: 'PART', description: 'Lichtmaschine' })],
      DE,
    );
    const [part, altteil] = buildDraftInvoiceItems(
      lines as DraftInvoiceLineItemInput[],
      'tenant-1',
    );

    expect(part.id).toBeDefined();
    expect(altteil).toMatchObject({
      tenant_id: 'tenant-1',
      linked_line_id: part.id,
      line_kind: InvoiceLineKind.ALTTEIL_VAT,
    });
    expect(altteil).toHaveProperty('core_value_net', d(50));
  });
});
