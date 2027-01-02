import { describe, expect, it, vi } from 'vitest';
import { InvoiceStatus, InvoiceTaxMode } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import { loadAccountingExportCandidates } from './accounting-export-candidates.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';
import { decodeDatevCsv } from './datev-csv.util.js';
import { DATEV_BUCHUNGSSTAPEL_COLUMN_HEADERS } from './datev-format.constants.js';
import { serializeDatevBuchungsstapel } from './datev-serializer.js';

const SERVICE_DATE =
  DATEV_BUCHUNGSSTAPEL_COLUMN_HEADERS.indexOf('Leistungsdatum');
const TAX_PERIOD = DATEV_BUCHUNGSSTAPEL_COLUMN_HEADERS.indexOf('Datum Zuord.');

const allocation = {
  profileCode: 'ACP-DATEV-DE-EUR-1',
  profileVersion: 1,
  sourceCategoryKey: 'labor',
  sourceCategoryLabel: 'Labor',
  revenueAccount: '8400',
  debtorAccount: '1400',
  taxMode: 'STANDARD',
  taxRate: '19.00',
  taxTreatment: 'automatic',
  buKey: null,
  countryIso: 'DE',
  currency: 'EUR',
};

const line = {
  id: 'l1',
  description: 'Labor',
  quantity: '1.000',
  unit_price: '100.00',
  tax_rate: '19.00',
  line_discount_type: null,
  line_discount_value: null,
  net: '100.00',
  tax: '19.00',
  gross: '119.00',
  revenue_group_name: 'Labor',
  accounting_allocation: allocation,
};

const seller = {
  name: 'Garage GmbH',
  country_iso: 'DE',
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
};

const customer = {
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
  address_country: 'DE',
};

function snapshot(
  kind: 'INVOICE' | 'CREDIT_NOTE',
  date: string,
  supply: [string, string],
) {
  return {
    schema_version: 2,
    document_kind: kind,
    template_version: 'invoice-pdf-v1',
    country_profile_version: 'legal-invoicing-v1',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    currency: 'EUR',
    seller,
    customer,
    vehicle: null,
    date,
    due_date: date,
    supply_date_from: supply[0],
    supply_date_to: supply[1],
    payment_terms: { days: 14, text: '14 days' },
    items: [line],
    tax_breakdown: [
      { rate: '19.00', net: '100.00', tax: '19.00', gross: '119.00' },
    ],
    total_net: '100.00',
    total_tax: '19.00',
    total_gross: '119.00',
    notes: null,
    tax_mode: InvoiceTaxMode.STANDARD,
    snapshot_created_at: `${date}T10:00:00.000Z`,
    original_document: { number: 'RE-1' },
  };
}

type Fixture = {
  invoiceDate?: string;
  supply?: [string, string];
  creditNote?: { date: string; reversalDate?: string };
};

async function loadRows({
  invoiceDate = '2027-01-04',
  supply = ['2026-12-29', '2026-12-29'],
  creditNote,
}: Fixture): Promise<AccountingExportBookingRow[]> {
  const none = { findMany: vi.fn().mockResolvedValue([]) };
  const day = (value: string) => new Date(`${value}T12:00:00Z`);
  const prisma = {
    invoiceDownPayment: { findMany: vi.fn().mockResolvedValue([]) },
    invoice: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'inv-1',
          invoice_number: 'RE-1',
          date: day(invoiceDate),
          site_id: 'site-1',
          legal_entity_id: 'le-1',
          status: InvoiceStatus.ISSUED,
          tax_mode: InvoiceTaxMode.STANDARD,
          snapshot: snapshot('INVOICE', invoiceDate, supply),
          items: [{ id: 'l1', accounting_snapshot: allocation }],
        },
      ]),
    },
    creditNote: {
      findMany: vi.fn().mockResolvedValue(
        creditNote
          ? [
              {
                id: 'cn-1',
                credit_number: 'GS-1',
                date: day(creditNote.date),
                site_id: 'site-1',
                snapshot: snapshot('CREDIT_NOTE', creditNote.date, supply),
                reversal_number: creditNote.reversalDate ? 'GS-2' : null,
                reversal_date: creditNote.reversalDate
                  ? day(creditNote.reversalDate)
                  : null,
                reversal_snapshot: {},
              },
            ]
          : [],
      ),
    },
    invoiceWriteOff: none,
    inventoryTransaction: none,
    vendorCreditNote: none,
    site: none,
    vehiclePurchase: none,
    vehiclePurchasePayment: none,
    vehicleTradeInRevaluation: none,
    vehicleSale: none,
    vehicleLedgerEntry: none,
    payment: { findMany: vi.fn().mockResolvedValue([]) },
    purchaseInvoice: none,
    legalEntity: none,
    accountingExport: none,
  } as unknown as PrismaService;

  const candidates = await loadAccountingExportCandidates(
    prisma,
    'tenant-1',
    'le-1',
    day('2026-12-01'),
    day('2027-04-30'),
    allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {}),
  );
  expect(candidates.flatMap((candidate) => candidate.blockers)).toEqual([]);
  return candidates.flatMap((candidate) => candidate.rows);
}

function serialize(
  rows: AccountingExportBookingRow[],
  serializerParams: Record<string, unknown>,
) {
  return serializeDatevBuchungsstapel({
    profile: {
      version: 1,
      profileCode: 'ACP-DATEV-DE-EUR-1',
      formatVersion: 'EXTF-700-Buchungsstapel-13',
      chart: 'SKR03',
      accountLength: 4,
      advisorNumber: '12345',
      clientNumber: '1',
      fiscalYearStartMonth: 1,
      defaultDebtorAccount: '1400',
      serializerParams,
      isEnabled: true,
    },
    dateFrom: '2027-01-01',
    dateTo: '2027-01-31',
    createdAt: new Date('2027-02-01T10:00:00.000Z'),
    rows,
  }).bytes;
}

const ON = { datev: { writeSupplyPeriod: true } };

/** `[Leistungsdatum, Datum Zuord. Steuerperiode]` of each data row, by document number. */
function supplyFields(bytes: Buffer): Record<string, [string, string]> {
  return Object.fromEntries(
    decodeDatevCsv(bytes)
      .trimEnd()
      .split('\r\n')
      .slice(2)
      .map((row) => {
        const fields = row.split(';');
        return [
          fields[10]?.replaceAll('"', ''),
          [fields[SERVICE_DATE], fields[TAX_PERIOD]],
        ];
      }),
  );
}

describe('AUT-4535: period of supply in the DATEV file', () => {
  it('WHEN work of 29 December is invoiced on 4 January THEN the file carries December', async () => {
    const fields = supplyFields(serialize(await loadRows({}), ON));

    expect([SERVICE_DATE, TAX_PERIOD]).toEqual([114, 115]);
    expect(fields['RE-1']).toEqual(['29122026', '29122026']);
  });

  it('WHEN the work spans two months THEN the last day of supply counts', async () => {
    const rows = await loadRows({ supply: ['2026-11-30', '2026-12-02'] });

    expect(supplyFields(serialize(rows, ON))['RE-1']).toEqual([
      '02122026',
      '02122026',
    ]);
  });

  it('WHEN supply and invoice are the same day THEN both fields carry that day', async () => {
    const rows = await loadRows({ supply: ['2027-01-04', '2027-01-04'] });

    expect(supplyFields(serialize(rows, ON))['RE-1']).toEqual([
      '04012027',
      '04012027',
    ]);
  });

  it('WHEN a later credit note is exported THEN it keeps the date of supply and is taxed in its own month', async () => {
    const rows = await loadRows({
      creditNote: { date: '2027-03-10', reversalDate: '2027-04-02' },
    });

    const fields = supplyFields(serialize(rows, ON));

    expect(fields['GS-1']).toEqual(['29122026', '10032027']);
    expect(fields['GS-2']).toEqual(['29122026', '02042027']);
  });

  it.each([{}, { datev: {} }, { datev: { writeSupplyPeriod: false } }])(
    'WHEN the setting is off (%j) THEN the file is identical to one without supply dates',
    async (params) => {
      const rows = await loadRows({ creditNote: { date: '2027-03-10' } });
      const today = rows.map(
        ({ supplyDate: _s, taxPeriodDate: _t, ...row }) => row,
      );

      expect(serialize(rows, params).equals(serialize(today, params))).toBe(
        true,
      );
      expect(supplyFields(serialize(rows, params))['RE-1']).toEqual(['', '']);
    },
  );

  it('WHEN a row has no date of supply THEN neither field is written', async () => {
    const rows = await loadRows({});
    const stockLike = rows.map(
      ({ supplyDate: _s, taxPeriodDate: _t, ...row }) => row,
    );

    expect(supplyFields(serialize(stockLike, ON))['RE-1']).toEqual(['', '']);
  });
});
