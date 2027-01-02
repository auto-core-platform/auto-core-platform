import { describe, expect, it, vi } from 'vitest';
import { InvoiceStatus, InvoiceTaxMode } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  allocationRulesForProfile,
  buildBmdAllocationRules,
  buildRzlAllocationRules,
  DATEV_ALLOCATION_RULES,
} from './accounting-export-allocation-rules.js';
import { loadAccountingExportCandidates } from './accounting-export-candidates.js';
import { buildRzlFibuImportLines } from './rzl-fibu-import.serializer.js';
import { RZL_FIBU_EURO_PUBLIC_FIELD_NAMES } from './rzl-format.constants.js';

// AUT-2942: a negative line (Altteilpfand, Nachlass) is booked on the opposite side.
const DATE = new Date('2026-12-10T12:00:00Z');

function allocation(countryIso: 'DE' | 'AT', revenueAccount: string) {
  return {
    profileCode:
      countryIso === 'AT' ? 'ACP-RZL-AT-EUR-1' : 'ACP-DATEV-DE-EUR-1',
    profileVersion: 1,
    sourceCategoryKey: 'manual_line',
    sourceCategoryLabel: 'Manual',
    revenueAccount,
    debtorAccount: '10000',
    taxMode: 'STANDARD',
    taxRate: '20.00',
    taxTreatment: 'automatic',
    buKey: null,
    countryIso,
    currency: 'EUR',
  };
}

function prismaWith(
  countryIso: 'DE' | 'AT',
  kind: 'INVOICE' | 'CREDIT_NOTE',
  lines: {
    id: string;
    net: string;
    tax: string;
    gross: string;
    account: string;
  }[],
  extra: Record<string, string> = {},
) {
  const snapshot = {
    schema_version: 2,
    document_kind: kind,
    template_version: 'invoice-pdf-v1',
    country_profile_version: 'legal-invoicing-v1',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    currency: 'EUR',
    seller: {
      name: 'Garage GmbH',
      country_iso: countryIso,
      address_street: 'Str 1',
      address_line2: null,
      address_zip: '10115',
      address_city: 'Berlin',
      tax_number: '12/345/67890',
      vat_id: null,
      iban: null,
      bic: null,
      bank_name: null,
      email: null,
      phone: null,
      registration_number: null,
      registration_court: null,
      representatives: null,
    },
    customer: {
      type: 'PRIVATE',
      company_name: null,
      first_name: 'Max',
      last_name: 'Muster',
      email: null,
      phone: null,
      vat_id: null,
      address_street: 'Str 2',
      address_city: 'Berlin',
      address_zip: '10115',
      address_country: countryIso,
    },
    vehicle: null,
    date: '2026-12-10',
    due_date: '2026-12-24',
    supply_date_from: '2026-12-10',
    supply_date_to: '2026-12-10',
    payment_terms: { days: 14, text: '14 days' },
    original_document: { number: 'RE-1' },
    items: lines.map((line) => ({
      id: line.id,
      description: 'Line',
      quantity: '1.000',
      unit_price: line.net,
      tax_rate: '20.00',
      line_discount_type: null,
      line_discount_value: null,
      net: line.net,
      tax: line.tax,
      gross: line.gross,
      revenue_group_name: 'Parts',
      accounting_allocation: allocation(countryIso, line.account),
    })),
    tax_breakdown: [],
    total_net: '250.00',
    total_tax: '50.00',
    total_gross: '300.00',
    ...extra,
    notes: null,
    tax_mode: 'STANDARD',
    snapshot_created_at: '2026-12-10T10:00:00.000Z',
  };
  const common = { date: DATE, site_id: 'site-1', legal_entity_id: 'le-1' };
  return {
    invoiceDownPayment: { findMany: vi.fn().mockResolvedValue([]) },
    invoice: {
      findMany: vi.fn().mockResolvedValue(
        kind === 'INVOICE'
          ? [
              {
                ...common,
                id: 'inv-1',
                invoice_number: 'RE-2026-0080',
                status: InvoiceStatus.ISSUED,
                tax_mode: InvoiceTaxMode.STANDARD,
                snapshot,
                items: lines.map((line) => ({
                  id: line.id,
                  accounting_snapshot: allocation(countryIso, line.account),
                })),
              },
            ]
          : [],
      ),
    },
    creditNote: {
      findMany: vi
        .fn()
        .mockResolvedValue(
          kind === 'CREDIT_NOTE'
            ? [{ ...common, id: 'cn-1', credit_number: 'GS-1', snapshot }]
            : [],
        ),
    },
    invoiceWriteOff: { findMany: vi.fn().mockResolvedValue([]) },
    inventoryTransaction: { findMany: vi.fn().mockResolvedValue([]) },
    vendorCreditNote: { findMany: vi.fn().mockResolvedValue([]) },
    site: { findMany: vi.fn().mockResolvedValue([]) },
    vehiclePurchase: { findMany: vi.fn().mockResolvedValue([]) },
    vehiclePurchasePayment: { findMany: vi.fn().mockResolvedValue([]) },
    vehicleTradeInRevaluation: { findMany: vi.fn().mockResolvedValue([]) },
    vehicleSale: { findMany: vi.fn().mockResolvedValue([]) },
    vehicleLedgerEntry: { findMany: vi.fn().mockResolvedValue([]) },
    payment: { findMany: vi.fn().mockResolvedValue([]) },
    purchaseInvoice: { findMany: vi.fn().mockResolvedValue([]) },
    legalEntity: { findMany: vi.fn().mockResolvedValue([]) },
    accountingExport: { findMany: vi.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
}

const LINES = [
  { id: 'l1', net: '300.00', tax: '60.00', gross: '360.00', account: '4000' },
  { id: 'l2', net: '-50.00', tax: '-10.00', gross: '-60.00', account: '4100' },
];

const rzlRules = buildRzlAllocationRules({ vat20: '20' });

const rzl = (
  fields: string[],
  name: (typeof RZL_FIBU_EURO_PUBLIC_FIELD_NAMES)[number],
) => fields[RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.indexOf(name)];

describe('negative document lines in the accounting export (AUT-2942)', () => {
  it('books a negative invoice line with positive amounts on the opposite side (RZL)', async () => {
    const [candidate] = await loadAccountingExportCandidates(
      prismaWith('AT', 'INVOICE', LINES),
      'tenant-1',
      'le-1',
      DATE,
      DATE,
      rzlRules,
    );

    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows.map((r) => [r.polarity, r.gross])).toEqual([
      ['S', '360.00'],
      ['H', '60.00'],
    ]);
    const lines = buildRzlFibuImportLines(candidate.rows, { vat20: '20' });
    // Only the tax of the reversed line carries a minus sign (handbook rule).
    expect(lines.map((f) => rzl(f, 'Steuerbetrag'))).toEqual([
      '0,00',
      '60,00',
      '-10,00',
    ]);
    expect(
      lines.flatMap((f) => [rzl(f, 'Sollbetrag'), rzl(f, 'Habenbetrag')]),
    ).not.toContainEqual(expect.stringMatching(/^-/));
  });

  it('books a negative invoice line on the opposite side for DATEV', async () => {
    const [candidate] = await loadAccountingExportCandidates(
      prismaWith('DE', 'INVOICE', LINES),
      'tenant-1',
      'le-1',
      DATE,
      DATE,
      DATEV_ALLOCATION_RULES,
    );

    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows.map((r) => [r.polarity, r.gross])).toEqual([
      ['S', '360.00'],
      ['H', '60.00'],
    ]);
  });

  it('books a negative credit-note line as a debit for DATEV', async () => {
    const [candidate] = await loadAccountingExportCandidates(
      prismaWith('DE', 'CREDIT_NOTE', LINES),
      'tenant-1',
      'le-1',
      DATE,
      DATE,
      DATEV_ALLOCATION_RULES,
    );

    expect(candidate.rows.map((r) => [r.polarity, r.gross])).toEqual([
      ['H', '360.00'],
      ['S', '60.00'],
    ]);
  });

  it('books a negative RZL credit-note line as a debit with the original invoice as OP reference', async () => {
    const [candidate] = await loadAccountingExportCandidates(
      prismaWith('AT', 'CREDIT_NOTE', LINES),
      'tenant-1',
      'le-1',
      DATE,
      DATE,
      rzlRules,
    );

    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows.map((r) => [r.polarity, r.gross])).toEqual([
      ['H', '360.00'],
      ['S', '60.00'],
    ]);
    const lines = buildRzlFibuImportLines(candidate.rows, { vat20: '20' });
    expect(lines.map((f) => rzl(f, 'Steuerbetrag'))).toEqual([
      '0,00',
      '-60,00',
      '10,00',
    ]);
    expect(lines.map((f) => rzl(f, 'OP-Nummer'))).toEqual(['1', '1', '1']);
    const signed = candidate.rows.reduce(
      (sum, r) => sum + (r.polarity === 'H' ? 1 : -1) * Number(r.gross),
      0,
    );
    expect(signed).toBe(300);
  });

  it('builds the rounding posting from the positive base row when a line is negative', async () => {
    const [candidate] = await loadAccountingExportCandidates(
      prismaWith('DE', 'INVOICE', LINES, {
        rounding_amount: '0.01',
        total_gross: '300.01',
      }),
      'tenant-1',
      'le-1',
      DATE,
      DATE,
      allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {
        roundingAccount: '4900',
      }),
    );

    expect(candidate.blockers).toEqual([]);
    expect(
      candidate.rows.map((r) => [r.polarity, r.revenueAccount, r.gross]),
    ).toEqual([
      ['S', '4000', '360.00'],
      ['H', '4100', '60.00'],
      ['S', '4900', '0.01'],
    ]);
  });

  it('blocks the document with its number for BMD, never a 500 at generate', async () => {
    const [candidate] = await loadAccountingExportCandidates(
      prismaWith('AT', 'INVOICE', LINES),
      'tenant-1',
      'le-1',
      DATE,
      DATE,
      buildBmdAllocationRules({ vat20: '20' }),
    );

    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers).toEqual([
      expect.objectContaining({
        code: 'EXPORT_AMOUNT_UNWRITABLE',
        documentNumber: 'RE-2026-0080',
      }),
    ]);
  });

  it('blocks an amount the file cannot carry instead of failing at generate', async () => {
    const [candidate] = await loadAccountingExportCandidates(
      prismaWith('DE', 'INVOICE', [
        { id: 'l1', net: '1e3', tax: '0.00', gross: '1e3', account: '4000' },
      ]),
      'tenant-1',
      'le-1',
      DATE,
      DATE,
      DATEV_ALLOCATION_RULES,
    );

    expect(candidate.blockers).toEqual([
      expect.objectContaining({ code: 'EXPORT_AMOUNT_UNWRITABLE' }),
    ]);
  });
});
