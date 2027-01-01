import { InvoiceStatus, InvoiceTaxMode, Prisma } from '@prisma/client';
import {
  collectiveLine,
  prepareCollective,
} from '../../invoices/collective/collective-invoice.spec.support.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  allocationRulesForProfile,
  buildDatevAllocationRules,
  buildRzlAllocationRules,
  DATEV_ALLOCATION_RULES,
} from './accounting-export-allocation-rules.js';
import {
  buildCreditRows,
  buildInvoiceRows,
  novaIssue,
  passThroughIssue,
  buildStockAdjustmentRows,
} from './accounting-export-booking-rows.js';
import {
  collectBlockersForInvoice,
  computeSignedTotals,
  loadAccountingExportCandidates,
} from './accounting-export-candidates.js';
import {
  novaAllocation,
  passThroughAllocation,
} from '../accounting-profile/pass-through-allocation.js';
import { listAccountingExportSites } from './accounting-export-scope.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';
import { buildBmdNtcsBookingFields } from './bmd-ntcs-import.serializer.js';
import { BMD_MTF_PUBLIC_FIELD_NAMES } from './bmd-format.constants.js';
import { buildRzlFibuImportLines } from './rzl-fibu-import.serializer.js';
import { RZL_FIBU_EURO_PUBLIC_FIELD_NAMES } from './rzl-format.constants.js';

describe('computeSignedTotals', () => {
  const baseRow = (
    overrides: Partial<AccountingExportBookingRow>,
  ): AccountingExportBookingRow => ({
    documentId: 'doc-1',
    documentKind: 'INVOICE',
    documentNumber: 'RE-1',
    documentDate: '2026-01-10',
    lineId: 'line-1',
    polarity: 'S',
    net: '100.00',
    tax: '20.00',
    taxRate: '20.00',
    gross: '120.00',
    debtorAccount: '1000',
    revenueAccount: '8400',
    buKey: null,
    bookingText: 'RE RE-1',
    ...overrides,
  });

  it('buckets signed totals by revenue account and frozen tax rate', () => {
    const totals = computeSignedTotals([
      baseRow({
        lineId: 'line-1',
        taxRate: '20.00',
        net: '100.00',
        tax: '20.00',
        gross: '120.00',
      }),
      baseRow({
        lineId: 'line-2',
        taxRate: '7.00',
        net: '50.00',
        tax: '3.50',
        gross: '53.50',
      }),
      baseRow({
        documentKind: 'CREDIT_NOTE',
        lineId: 'line-3',
        polarity: 'H',
        taxRate: '20.00',
        net: '100.00',
        tax: '20.00',
        gross: '120.00',
      }),
    ]);

    expect(totals).toEqual([
      {
        account: '8400',
        taxRate: '20.00',
        net: '0.00',
        tax: '0.00',
        gross: '0.00',
      },
      {
        account: '8400',
        taxRate: '7.00',
        net: '50.00',
        tax: '3.50',
        gross: '53.50',
      },
    ]);
  });
});

describe('AUT-1087: accounting export booking rows use per-rate VAT, not informational line VAT', () => {
  const allocation = {
    profileCode: 'ACP-DATEV-DE-EUR-1',
    profileVersion: 1,
    sourceCategoryKey: 'parts',
    sourceCategoryLabel: 'Parts',
    revenueAccount: '8400',
    debtorAccount: '1000',
    taxMode: 'STANDARD' as const,
    taxRate: '20.00',
    taxTreatment: 'automatic' as const,
    buKey: null,
    countryIso: 'DE' as const,
    currency: 'EUR' as const,
  };

  const makeLine = (id: string) => ({
    id,
    description: 'Part',
    quantity: '1.000',
    unit_price: '10.02',
    tax_rate: '20.00',
    line_discount_type: null,
    line_discount_value: null,
    net: '10.02',
    tax: '2.00',
    gross: '12.02',
    revenue_group_name: 'Parts',
    accounting_allocation: allocation,
  });

  const baseSnapshot = (tax: string, gross: string) => ({
    schema_version: 2 as const,
    document_kind: 'INVOICE' as const,
    template_version: 'invoice-pdf-v1',
    country_profile_version: 'legal-invoicing-v1',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    currency: 'EUR' as const,
    seller: {
      name: 'Garage GmbH',
      country_iso: 'DE' as const,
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
      type: 'PRIVATE' as const,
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
    },
    vehicle: null,
    date: '2026-10-01',
    due_date: '2026-10-15',
    supply_date_from: '2026-10-01',
    supply_date_to: '2026-10-01',
    payment_terms: { days: 14, text: '14 days' },
    items: [makeLine('l1'), makeLine('l2'), makeLine('l3')],
    tax_breakdown: [{ rate: '20.00', net: '30.06', tax, gross }],
    total_net: '30.06',
    total_tax: tax,
    total_gross: gross,
    notes: null,
    tax_mode: InvoiceTaxMode.STANDARD,
    snapshot_created_at: '2026-10-01T10:00:00.000Z',
  });

  const roundedCandidates = (
    countryIso: 'AT' | 'DE',
    roundingAmount = '0.01',
    invoiceNumber = 'RE-1',
    taxKey: { taxTreatment?: string; buKey?: string } = {},
  ) => {
    const roundedAllocation = { ...allocation, countryIso, ...taxKey };
    const snapshot = {
      ...baseSnapshot('5.00', '29.99'),
      items: ['l1', 'l2', 'l3'].map((id) => ({
        ...makeLine(id),
        unit_price: '8.33',
        net: '8.33',
        tax: '1.67',
        gross: '10.00',
        accounting_allocation: roundedAllocation,
      })),
      tax_breakdown: [
        { rate: '20.00', net: '24.99', tax: '5.00', gross: '29.99' },
      ],
      total_net: '24.99',
      rounding_amount: roundingAmount,
      total_gross: roundingAmount === '0.01' ? '30.00' : '29.98',
    };
    const date = new Date('2026-10-01T12:00:00Z');
    const common = { date, site_id: 'site-1', legal_entity_id: 'le-1' };
    const prisma = {
      invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
      invoice: {
        findMany: jest.fn().mockResolvedValue([
          {
            ...common,
            id: 'inv-1',
            invoice_number: invoiceNumber,
            status: InvoiceStatus.ISSUED,
            tax_mode: InvoiceTaxMode.STANDARD,
            snapshot,
            items: snapshot.items.map((item) => ({
              id: item.id,
              accounting_snapshot: roundedAllocation,
            })),
          },
        ]),
      },
      creditNote: {
        findMany: jest.fn().mockResolvedValue([
          {
            ...common,
            id: 'cn-1',
            credit_number: 'CN-1',
            snapshot: {
              ...snapshot,
              document_kind: 'CREDIT_NOTE',
              original_document: { number: 'RE-1' },
            },
          },
        ]),
      },
      invoiceWriteOff: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      vendorCreditNote: { findMany: jest.fn().mockResolvedValue([]) },
      site: { findMany: jest.fn().mockResolvedValue([]) },
      vehiclePurchase: { findMany: jest.fn().mockResolvedValue([]) },
      vehiclePurchasePayment: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleTradeInRevaluation: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleLedgerEntry: { findMany: jest.fn().mockResolvedValue([]) },
      payment: { findMany: jest.fn().mockResolvedValue([]) },
      purchaseInvoice: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: { findMany: jest.fn().mockResolvedValue([]) },
      accountingExport: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    return { prisma, date, snapshot };
  };

  it.each([
    { profile: 'ACP-DATEV-DE-EUR-1', country: 'DE' as const, key: undefined },
    { profile: 'ACP-RZL-AT-EUR-1', country: 'AT' as const, key: 'rzl' },
    { profile: 'ACP-BMD-AT-EUR-1', country: 'AT' as const, key: 'bmd' },
  ])(
    'AUT-2226: blocks an invoice number with a semicolon for $profile instead of throwing in the serializer',
    async ({ profile, country, key }) => {
      const { prisma, date } = roundedCandidates(country, '0.00', 'RE;1');
      const rules = allocationRulesForProfile(profile, {
        ...(key ? { [key]: { steuercodes: { vat20: '20' } } } : {}),
      });
      const candidates = await loadAccountingExportCandidates(
        prisma,
        'tenant-1',
        'le-1',
        date,
        date,
        rules,
      );
      const invoice = candidates.find(({ kind }) => kind === 'INVOICE');

      expect(invoice).toMatchObject({
        rows: [],
        blockers: [
          {
            code: 'ACCOUNTING_MAPPING_INCOMPLETE',
            documentId: 'inv-1',
            documentKind: 'INVOICE',
            documentNumber: 'RE;1',
            message: expect.stringContaining('Document number of RE;1'),
          },
        ],
      });
    },
  );

  it.each(['3;9', '"9"', '-9'])(
    'AUT-4864: blocks the BU key %s, which the DATEV file cannot carry in quotes',
    async (buKey) => {
      const { prisma, date } = roundedCandidates('DE', '0.00', 'RE-1', {
        taxTreatment: 'manual_bu',
        buKey,
      });
      const candidates = await loadAccountingExportCandidates(
        prisma,
        'tenant-1',
        'le-1',
        date,
        date,
        allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {}),
      );
      const invoice = candidates.find(({ kind }) => kind === 'INVOICE');

      expect(invoice).toMatchObject({
        rows: [],
        blockers: [
          {
            code: 'ACCOUNTING_MAPPING_INCOMPLETE',
            documentId: 'inv-1',
            message: 'BU key of RE-1 cannot be written to the export file.',
          },
        ],
      });
    },
  );

  it('AUT-640: the customer and the warranty invoice of one workshop order are both exported, internal work never is', async () => {
    const date = new Date('2026-10-01T12:00:00Z');
    const common = {
      date,
      site_id: 'site-1',
      legal_entity_id: 'le-1',
      status: InvoiceStatus.ISSUED,
      tax_mode: InvoiceTaxMode.STANDARD,
      workshop_order_id: 'wo-1',
    };
    const snapshot = {
      ...baseSnapshot('2.00', '12.02'),
      items: [makeLine('l1')],
      tax_breakdown: [
        { rate: '20.00', net: '10.02', tax: '2.00', gross: '12.02' },
      ],
      total_net: '10.02',
    };
    const item = { id: 'l1', accounting_snapshot: allocation };
    const prisma = {
      invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
      invoice: {
        findMany: jest.fn().mockResolvedValue([
          {
            ...common,
            id: 'inv-customer',
            invoice_number: 'RE-CUSTOMER',
            cost_bearer: 'CUSTOMER',
            customer_id: 'cust-1',
            snapshot,
            items: [item],
          },
          {
            ...common,
            id: 'inv-warranty',
            invoice_number: 'RE-WARRANTY',
            cost_bearer: 'WARRANTY',
            customer_id: 'importer-1',
            snapshot,
            items: [item],
          },
        ]),
      },
      creditNote: { findMany: jest.fn().mockResolvedValue([]) },
      invoiceWriteOff: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      vendorCreditNote: { findMany: jest.fn().mockResolvedValue([]) },
      site: { findMany: jest.fn().mockResolvedValue([]) },
      vehiclePurchase: { findMany: jest.fn().mockResolvedValue([]) },
      vehiclePurchasePayment: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleTradeInRevaluation: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleLedgerEntry: { findMany: jest.fn().mockResolvedValue([]) },
      payment: { findMany: jest.fn().mockResolvedValue([]) },
      purchaseInvoice: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: { findMany: jest.fn().mockResolvedValue([]) },
      accountingExport: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;

    const candidates = await loadAccountingExportCandidates(
      prisma,
      'tenant-1',
      'le-1',
      date,
      date,
      allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {
        roundingAccount: '4900',
      }),
    );

    // Two invoices, no document for the internal share: it never becomes an invoice.
    expect(
      candidates.map(({ kind, number, blockers }) => ({
        kind,
        number,
        blockers,
      })),
    ).toEqual([
      { kind: 'INVOICE', number: 'RE-CUSTOMER', blockers: [] },
      { kind: 'INVOICE', number: 'RE-WARRANTY', blockers: [] },
    ]);
    for (const candidate of candidates) {
      expect(candidate.rows.length).toBeGreaterThan(0);
    }
  });

  it.each([
    {
      profile: 'ACP-DATEV-DE-EUR-1',
      country: 'DE' as const,
      serializer: null,
      amount: '0.01',
    },
    {
      profile: 'ACP-DATEV-DE-EUR-1',
      country: 'DE' as const,
      serializer: null,
      amount: '-0.01',
    },
    {
      profile: 'ACP-RZL-AT-EUR-1',
      country: 'AT' as const,
      serializer: 'rzl',
      amount: '0.01',
    },
    {
      profile: 'ACP-RZL-AT-EUR-1',
      country: 'AT' as const,
      serializer: 'rzl',
      amount: '-0.01',
    },
    {
      profile: 'ACP-BMD-AT-EUR-1',
      country: 'AT' as const,
      serializer: 'bmd',
      amount: '0.01',
    },
    {
      profile: 'ACP-BMD-AT-EUR-1',
      country: 'AT' as const,
      serializer: 'bmd',
      amount: '-0.01',
    },
  ])(
    'books the full signed invoice and credit payable for $profile with $amount rounding',
    async ({ profile, country, serializer, amount }) => {
      const { prisma, date, snapshot } = roundedCandidates(country, amount);
      const configuredCodes = { vat20: '20' };
      const rules = allocationRulesForProfile(profile, {
        roundingAccount: '4900',
        ...(serializer
          ? {
              roundingSteuercode: '0',
              [serializer]: { steuercodes: configuredCodes },
            }
          : {}),
      });
      const candidates = await loadAccountingExportCandidates(
        prisma,
        'tenant-1',
        'le-1',
        date,
        date,
        rules,
      );

      // A negative rounding is booked on the opposite side, without a minus sign.
      const negative = amount.startsWith('-');
      const invoiceSide = negative ? 'H' : 'S';
      const creditSide = negative ? 'S' : 'H';
      expect(
        candidates.map(({ kind, blockers, rows }) => {
          const totals = computeSignedTotals(rows);
          const rounding = rows.find((row) => row.revenueAccount === '4900');
          const field = (names: readonly string[], name: string) => {
            if (!rounding || !serializer) return undefined;
            const fields =
              serializer === 'rzl'
                ? buildRzlFibuImportLines([rounding], configuredCodes)[0]
                : buildBmdNtcsBookingFields(rounding, configuredCodes);
            return fields[names.indexOf(name)];
          };
          const columns: readonly string[] =
            serializer === 'rzl'
              ? RZL_FIBU_EURO_PUBLIC_FIELD_NAMES
              : BMD_MTF_PUBLIC_FIELD_NAMES;
          return {
            kind,
            blockers,
            gross: totals
              .reduce((sum, row) => sum.add(row.gross), new Prisma.Decimal(0))
              .toFixed(2),
            tax: totals
              .reduce((sum, row) => sum.add(row.tax), new Prisma.Decimal(0))
              .toFixed(2),
            rounding: rounding && {
              gross: rounding.gross,
              net: rounding.net,
              tax: rounding.tax,
              debtor: rounding.debtorAccount,
              buKey: rounding.buKey,
            },
            code: field(
              columns,
              serializer === 'rzl' ? 'USt-Schluessel' : 'Steuercode',
            ),
            side:
              serializer === 'rzl'
                ? field(columns, 'Sollbetrag') &&
                  (field(columns, 'Sollbetrag') === '0,00' ? 'H' : 'S')
                : field(columns, 'Sollhabenkennzeichen'),
            polarity: rounding?.polarity,
          };
        }),
      ).toEqual([
        {
          kind: 'CREDIT_NOTE',
          blockers: [],
          gross: '-' + snapshot.total_gross,
          tax: '-5.00',
          rounding: {
            gross: '0.01',
            net: '0.00',
            tax: '0.00',
            debtor: '1000',
            buKey: null,
          },
          code: serializer ? '0' : undefined,
          side: serializer ? creditSide : undefined,
          polarity: creditSide,
        },
        {
          kind: 'INVOICE',
          blockers: [],
          gross: snapshot.total_gross,
          tax: '5.00',
          rounding: {
            gross: '0.01',
            net: '0.00',
            tax: '0.00',
            debtor: '1000',
            buKey: null,
          },
          code: serializer ? '0' : undefined,
          side: serializer ? invoiceSide : undefined,
          polarity: invoiceSide,
        },
      ]);
    },
  );

  it.each([
    { label: 'the account is missing', amount: '0.01', params: {} },
    {
      label: 'the Austrian non-VAT code is missing',
      amount: '0.01',
      params: { roundingAccount: '4900' },
    },
  ])(
    'blocks both documents without writing incomplete rows when $label',
    async ({ amount, params }) => {
      const { prisma, date } = roundedCandidates('AT', amount);
      const rules = allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
        ...params,
        rzl: { steuercodes: { vat20: '20' } },
      });
      const candidates = await loadAccountingExportCandidates(
        prisma,
        'tenant-1',
        'le-1',
        date,
        date,
        rules,
      );

      expect(
        candidates.map(({ kind, blockers, rows }) => ({
          kind,
          codes: blockers.map((blocker) => blocker.code),
          rows,
        })),
      ).toEqual([
        {
          kind: 'CREDIT_NOTE',
          codes: ['ROUNDING_ACCOUNT_MISSING'],
          rows: [],
        },
        { kind: 'INVOICE', codes: ['ROUNDING_ACCOUNT_MISSING'], rows: [] },
      ]);
    },
  );

  it('AUT-1087 Anti-criterion 3: exports per-rate VAT (6.01 / 36.07) instead of informational line VAT sum (6.00 / 36.06)', () => {
    const rows = buildInvoiceRows(
      {
        id: 'inv-1',
        invoice_number: 'RE-2026-0001',
        snapshot: baseSnapshot('6.01', '36.07'),
        items: [
          { id: 'l1', accounting_snapshot: allocation },
          { id: 'l2', accounting_snapshot: allocation },
          { id: 'l3', accounting_snapshot: allocation },
        ],
      },
      '2026-10-01',
      DATEV_ALLOCATION_RULES,
    );

    // AUT-2596: no doubled "RE", no id.
    expect(rows.map((row) => row.bookingText)).toEqual([
      'Rechnung RE-2026-0001',
      'Rechnung RE-2026-0001',
      'Rechnung RE-2026-0001',
    ]);

    const totals = computeSignedTotals(rows);
    expect(totals).toEqual([
      {
        account: '8400',
        taxRate: '20.00',
        net: '30.06',
        tax: '6.01',
        gross: '36.07',
      },
    ]);
  });

  const withOwnAccountLine = (own = passThroughAllocation) => {
    const fee = own(allocation);
    const base = baseSnapshot('6.01', '36.07');
    const snapshot = {
      ...base,
      items: [
        ...base.items,
        {
          ...makeLine('fee'),
          unit_price: '180.00',
          tax_rate: '0.00',
          net: '180.00',
          tax: '0.00',
          gross: '180.00',
          accounting_allocation: fee,
        },
      ],
      tax_breakdown: [
        { rate: '0.00', net: '180.00', tax: '0.00', gross: '180.00' },
        ...base.tax_breakdown,
      ],
      total_net: '210.06',
      total_gross: '216.07',
    };
    return {
      id: 'inv-1',
      invoice_number: 'RE-2026-0001',
      snapshot,
      items: snapshot.items.map((item) => ({
        id: item.id,
        accounting_snapshot: item.accounting_allocation,
      })),
    };
  };

  it.each([
    [
      'AUT-4550: money paid for the customer',
      passThroughAllocation,
      { passThroughAccount: '1590' },
      '1590',
    ],
    ['AUT-4555: NoVA', novaAllocation, { novaAccount: '3540' }, '3540'],
  ])(
    '%s books to its own account without a tax code',
    (_case, own, accounts, account) => {
      const rows = buildInvoiceRows(withOwnAccountLine(own), '2026-10-01', {
        ...DATEV_ALLOCATION_RULES,
        passThroughAccount: '9999',
        novaAccount: '8888',
        ...accounts,
      });
      const fee = rows.find((row) => row.revenueAccount === account);
      expect(fee).toMatchObject({ roundingSteuercode: '' });
      expect(computeSignedTotals(rows).map((row) => row.account)).toEqual([
        account,
        '8400',
      ]);
    },
  );

  it('AUT-4555 case 24: blocks an invoice with a NoVA line while the NoVA account is missing', () => {
    const invoice = {
      ...withOwnAccountLine(novaAllocation),
      status: InvoiceStatus.ISSUED,
      site_id: 'site-1',
      legal_entity_id: 'le-1',
      tax_mode: InvoiceTaxMode.STANDARD,
    };
    const codes = (rules: typeof DATEV_ALLOCATION_RULES) =>
      collectBlockersForInvoice(invoice, rules).map((blocker) => blocker.code);
    expect(codes(DATEV_ALLOCATION_RULES)).toContain('NOVA_ACCOUNT_MISSING');
    expect(codes({ ...DATEV_ALLOCATION_RULES, novaAccount: '3540' })).toEqual(
      [],
    );
  });

  it('AUT-4550: names the missing pass-through account in the readiness check', () => {
    expect(passThroughIssue(DATEV_ALLOCATION_RULES)?.code).toBe(
      'PASS_THROUGH_ACCOUNT_MISSING',
    );
    expect(
      passThroughIssue({
        ...DATEV_ALLOCATION_RULES,
        passThroughAccount: '1590',
      }),
    ).toBeNull();
  });

  it('AUT-4555 case 24: names the missing NoVA account in the readiness check', () => {
    expect(novaIssue(DATEV_ALLOCATION_RULES)?.code).toBe(
      'NOVA_ACCOUNT_MISSING',
    );
    expect(
      novaIssue({ ...DATEV_ALLOCATION_RULES, novaAccount: '3540' }),
    ).toBeNull();
  });

  it('AUT-1087 Anti-criterion 2: keeps pre-change issued invoice export totals unchanged (6.00 / 36.06)', () => {
    const rows = buildInvoiceRows(
      {
        id: 'inv-old',
        invoice_number: 'RE-2026-0000',
        snapshot: baseSnapshot('6.00', '36.06'),
        items: [
          { id: 'l1', accounting_snapshot: allocation },
          { id: 'l2', accounting_snapshot: allocation },
          { id: 'l3', accounting_snapshot: allocation },
        ],
      },
      '2026-10-01',
      DATEV_ALLOCATION_RULES,
    );

    const totals = computeSignedTotals(rows);
    expect(totals).toEqual([
      {
        account: '8400',
        taxRate: '20.00',
        net: '30.06',
        tax: '6.00',
        gross: '36.06',
      },
    ]);
  });

  it('AUT-1087: exports credit note per-rate VAT (6.01 / 36.07) when snapshot tax_breakdown is per-rate', () => {
    const inv = baseSnapshot('6.01', '36.07');
    const cnSnapshot = {
      ...inv,
      document_kind: 'CREDIT_NOTE' as const,
      credit_title: 'Stornorechnung' as const,
      original_document: {
        id: 'inv-1',
        number: 'RE-2026-0001',
        date: '2026-10-01',
        reason: 'Full cancellation',
        snapshot_version: 2,
      },
    };

    const rows = buildCreditRows(
      {
        id: 'cn-1',
        credit_number: 'CN-2026-0001',
        snapshot: cnSnapshot,
      },
      DATEV_ALLOCATION_RULES,
    );

    // AUT-2596: German label instead of "CN", reference to the original invoice.
    expect(rows[0].bookingText).toBe('Gutschrift CN-2026-0001 zu RE-2026-0001');
    expect(rows[0].bookingText).not.toMatch(/^CN |RE RE/);

    const totals = computeSignedTotals(rows);
    expect(totals).toEqual([
      {
        account: '8400',
        taxRate: '20.00',
        net: '-30.06',
        tax: '-6.01',
        gross: '-36.07',
      },
    ]);
  });

  it('AUT-1348: books an amount credit line (Preisnachlass) with the original revenue account and rate and reconciles with tax_breakdown', () => {
    const base = baseSnapshot('6.00', '36.00');
    const amountLine = {
      ...makeLine('amount-line'),
      description: 'Preisnachlass: Part',
      unit_price: '10.00',
      net: '10.00',
      tax: '2.00',
      gross: '12.00',
      credit_amount_net: '10.00',
    };
    const quantityLine = {
      ...makeLine('quantity-line'),
      unit_price: '20.00',
      net: '20.00',
      tax: '4.00',
      gross: '24.00',
      accounting_allocation: { ...allocation, revenueAccount: '8300' },
    };
    const cnSnapshot = {
      ...base,
      items: [amountLine, quantityLine],
      tax_breakdown: [
        { rate: '20.00', net: '30.00', tax: '6.00', gross: '36.00' },
      ],
      total_net: '30.00',
      document_kind: 'CREDIT_NOTE' as const,
      credit_title: 'Rechnungskorrektur' as const,
      original_document: {
        id: 'inv-1',
        number: 'RE-2026-0001',
        date: '2026-10-01',
        reason: 'Kulanz',
        snapshot_version: 2,
      },
    };

    const rows = buildCreditRows(
      { id: 'cn-2', credit_number: 'CN-2026-0002', snapshot: cnSnapshot },
      DATEV_ALLOCATION_RULES,
    );

    expect(rows.map((row) => row.lineId)).toEqual([
      'amount-line',
      'quantity-line',
    ]);
    expect(rows[0]).toMatchObject({
      documentKind: 'CREDIT_NOTE',
      polarity: 'H',
      revenueAccount: '8400',
      taxRate: '20.00',
      net: '10.00',
      tax: '2.00',
      gross: '12.00',
    });
    expect(rows[1]).toMatchObject({
      revenueAccount: '8300',
      net: '20.00',
      tax: '4.00',
      gross: '24.00',
    });
    expect(computeSignedTotals(rows)).toEqual([
      {
        account: '8300',
        taxRate: '20.00',
        net: '-20.00',
        tax: '-4.00',
        gross: '-24.00',
      },
      {
        account: '8400',
        taxRate: '20.00',
        net: '-10.00',
        tax: '-2.00',
        gross: '-12.00',
      },
    ]);
  });

  it('AUT-2948: books a credit note under its own prefixed number', () => {
    const rows = buildCreditRows(
      {
        id: 'cn-3',
        credit_number: 'GS2-2026-0002',
        snapshot: {
          ...baseSnapshot('4.00', '24.00'),
          items: [makeLine('line-1')],
          document_kind: 'CREDIT_NOTE' as const,
          credit_title: 'Rechnungskorrektur' as const,
          original_document: {
            id: 'inv-1',
            number: 'RE2-2026-0001',
            date: '2026-10-01',
            reason: 'Return',
            snapshot_version: 2,
          },
        },
      },
      DATEV_ALLOCATION_RULES,
    );

    expect(rows.map((row) => row.documentNumber)).toEqual(['GS2-2026-0002']);
  });
});

describe('AUT-4541: collective invoices in the export', () => {
  it('books each line and matches the VAT of the invoice', async () => {
    const { snapshot, allocations } = await prepareCollective({
      lines: ['1', '2', '3'].map((id) => collectiveLine(id, '1', '0.33')),
    });
    const invoice = {
      id: 'inv-collective',
      status: InvoiceStatus.ISSUED,
      invoice_number: 'SR-1',
      site_id: snapshot.site_id,
      legal_entity_id: snapshot.legal_entity_id,
      tax_mode: InvoiceTaxMode.STANDARD,
      snapshot,
      items: snapshot.items.map(({ id }) => ({
        id,
        accounting_snapshot: allocations.get(id),
      })),
    };
    const rules = buildRzlAllocationRules({ vat20: '20' });

    expect(collectBlockersForInvoice(invoice, rules)).toEqual([]);
    const rows = buildInvoiceRows(invoice, snapshot.date, rules);
    expect(rows).toHaveLength(3);
    const sum = (amounts: string[]) =>
      Prisma.Decimal.sum(...amounts).toFixed(2);
    // The rounded VAT of the lines alone would be 0.21.
    expect({
      net: sum(rows.map((row) => row.net)),
      tax: sum(rows.map((row) => row.tax)),
      gross: sum(rows.map((row) => row.gross)),
    }).toEqual({ net: '0.99', tax: '0.20', gross: '1.19' });
  });
});

describe('AUT-1049: valued stock corrections as Bestandsveränderung', () => {
  const makeAdjustmentTx = (overrides: Record<string, unknown> = {}) => ({
    id: '11111111-1111-4111-8111-111111111111',
    seq: BigInt(101),
    site_id: 'site-1',
    quantity: new Prisma.Decimal('2.000'),
    cost_basis: new Prisma.Decimal('10.0000'),
    reason: 'INVENTORY_COUNT' as const,
    note: null,
    reversal_of_transaction_id: null,
    reversed_by: [] as { id: string }[],
    item: { sku: 'BRK-001', name: 'Brake Pad' },
    createdAt: new Date('2026-03-10T10:00:00.000Z'),
    ...overrides,
  });

  it('rounds extended Wert (quantity * unit cost) to 2 decimals, never 4 decimals (Anti-criterion 5)', () => {
    const rows = buildStockAdjustmentRows(
      makeAdjustmentTx({
        quantity: new Prisma.Decimal('2.000'),
        cost_basis: new Prisma.Decimal('1.2345'),
      }),
      '2026-03-10',
      '5800',
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      documentKind: 'STOCK_ADJUSTMENT',
      polarity: 'S',
      net: '2.47',
      tax: '0.00',
      taxRate: '0.00',
      gross: '2.47',
      revenueAccount: '5800',
      debtorAccount: '',
      buKey: null,
    });
  });

  it('emits S for plus correction and H for minus correction, defaulting account to empty when unmapped', () => {
    const plusRows = buildStockAdjustmentRows(
      makeAdjustmentTx({
        id: '11111111-1111-4111-8111-111111111111',
        seq: BigInt(101),
        quantity: new Prisma.Decimal('3.000'),
        cost_basis: new Prisma.Decimal('12.5000'),
      }),
      '2026-03-10',
    );
    const minusRows = buildStockAdjustmentRows(
      makeAdjustmentTx({
        id: '22222222-2222-4222-8222-222222222222',
        seq: BigInt(102),
        quantity: new Prisma.Decimal('-2.000'),
        cost_basis: new Prisma.Decimal('12.5000'),
        reason: 'DAMAGE',
      }),
      '2026-03-11',
    );

    expect(plusRows[0]).toMatchObject({
      polarity: 'S',
      gross: '37.50',
      revenueAccount: '',
      debtorAccount: '',
      buKey: null,
    });
    expect(minusRows[0]).toMatchObject({
      polarity: 'H',
      gross: '25.00',
      revenueAccount: '',
      debtorAccount: '',
      buKey: null,
    });
    expect(computeSignedTotals([...plusRows, ...minusRows])).toEqual([
      {
        account: '',
        taxRate: '0.00',
        net: '12.50',
        tax: '0.00',
        gross: '12.50',
      },
    ]);
  });

  it('includes reversal pointers on both original and Gegenbuchung and nets to zero (Scenario 3)', () => {
    const origId = '11111111-aaaa-4111-8111-111111111111';
    const revId = '22222222-bbbb-4222-8222-222222222222';
    const origRows = buildStockAdjustmentRows(
      makeAdjustmentTx({
        id: origId,
        seq: BigInt(201),
        quantity: new Prisma.Decimal('4.000'),
        cost_basis: new Prisma.Decimal('15.0000'),
        reversed_by: [{ id: revId }],
      }),
      '2026-03-12',
      '5800',
    );
    const revRows = buildStockAdjustmentRows(
      makeAdjustmentTx({
        id: revId,
        seq: BigInt(202),
        quantity: new Prisma.Decimal('-4.000'),
        cost_basis: new Prisma.Decimal('15.0000'),
        reversal_of_transaction_id: origId,
      }),
      '2026-03-12',
      '5800',
    );

    expect(origRows[0].bookingText).toBe(
      'Bestand BRK-001 Inventurdifferenz (storniert)',
    );
    expect(revRows[0].bookingText).toBe(
      'Bestand BRK-001 Inventurdifferenz (Storno)',
    );
    for (const row of [...origRows, ...revRows]) {
      expect(row.bookingText).not.toMatch(/[0-9a-f]{8}/);
    }
    expect(computeSignedTotals([...origRows, ...revRows])).toEqual([
      {
        account: '5800',
        taxRate: '0.00',
        net: '0.00',
        tax: '0.00',
        gross: '0.00',
      },
    ]);
  });

  it('AUT-2596: breakage booking fills both accounts and has a German text without ids', () => {
    const rows = buildStockAdjustmentRows(
      makeAdjustmentTx({
        id: 'c8cc3a13-0000-4000-8000-000000000000',
        seq: BigInt(62),
        quantity: new Prisma.Decimal('-1.000'),
        cost_basis: new Prisma.Decimal('18.5000'),
        reason: 'BREAKAGE',
        item: { sku: 'OF-1007-MAH', name: 'Oil' },
      }),
      '2026-11-30',
      '3200',
      '1100',
    );

    expect(rows[0]).toMatchObject({
      polarity: 'H',
      gross: '18.50',
      debtorAccount: '1100',
      revenueAccount: '3200',
      bookingText: 'Bestand OF-1007-MAH Bruch',
    });
    expect(rows[0].bookingText).not.toMatch(/BREAKAGE|c8cc3a13/);
  });

  it.each([
    ['INVENTORY_COUNT', 'Inventurdifferenz'],
    ['BREAKAGE', 'Bruch'],
    ['SHRINKAGE', 'Schwund'],
    ['FOUND', 'Fund'],
    ['BOOKING_ERROR', 'Buchungskorrektur'],
    ['OTHER', 'Bestandskorrektur'],
  ])('AUT-2596: reason %s is written as %s', (reason, label) => {
    const rows = buildStockAdjustmentRows(
      makeAdjustmentTx({ reason: reason as never }),
      '2026-11-30',
      '3200',
      '1100',
    );
    expect(rows[0].bookingText).toBe(`Bestand BRK-001 ${label}`);
  });

  it.each([
    [{ stockAdjustmentAccount: '3200' }, 'Bestandskonto'],
    [{ stockAdjustmentStockAccount: '1100' }, 'Gegenkonto Bestandsveränderung'],
    [{}, 'Bestandskonto und Gegenkonto Bestandsveränderung'],
  ])(
    'AUT-2596: blocks a stock adjustment while a second account is missing (%j)',
    async (params, missing) => {
      const tx = makeAdjustmentTx({});
      const prismaMock = {
        invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
        invoice: { findMany: jest.fn().mockResolvedValue([]) },
        creditNote: { findMany: jest.fn().mockResolvedValue([]) },
        invoiceWriteOff: { findMany: jest.fn().mockResolvedValue([]) },
        inventoryTransaction: { findMany: jest.fn().mockResolvedValue([tx]) },
        vendorCreditNote: { findMany: jest.fn().mockResolvedValue([]) },
        site: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchase: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchasePayment: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleTradeInRevaluation: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleLedgerEntry: { findMany: jest.fn().mockResolvedValue([]) },
        payment: { findMany: jest.fn().mockResolvedValue([]) },
        purchaseInvoice: { findMany: jest.fn().mockResolvedValue([]) },
        legalEntity: { findMany: jest.fn().mockResolvedValue([]) },
        accountingExport: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as PrismaService;

      const candidates = await loadAccountingExportCandidates(
        prismaMock,
        'tenant-1',
        'le-1',
        new Date('2026-03-01T00:00:00.000Z'),
        new Date('2026-03-31T00:00:00.000Z'),
        allocationRulesForProfile('ACP-RZL-AT-EUR-1', params),
      );

      expect(candidates[0].rows).toEqual([]);
      expect(candidates[0].blockers).toEqual([
        expect.objectContaining({
          code: 'ACCOUNTING_MAPPING_INCOMPLETE',
          documentKind: 'STOCK_ADJUSTMENT',
          message: `Bestandsbuchung ohne Konto: ${missing} in den Buchhaltungseinstellungen eintragen.`,
        }),
      ]);
      expect(candidates[0].blockers[0].message).not.toMatch(/[0-9a-f]{8}-/);
    },
  );

  it.each([
    ['winter time', '2026-11-30T23:30:00.000Z', '2026-12-01'],
    ['winter time, before midnight', '2026-11-30T22:30:00.000Z', '2026-11-30'],
    ['summer time', '2026-06-30T22:30:00.000Z', '2026-07-01'],
    ['summer time, before midnight', '2026-06-30T21:30:00.000Z', '2026-06-30'],
  ])(
    'AUT-2895: dates a stock adjustment by the Vienna day (%s)',
    async (_label, createdAt, expected) => {
      const findMany = jest
        .fn()
        .mockResolvedValue([
          makeAdjustmentTx({ createdAt: new Date(createdAt) }),
        ]);
      const prismaMock = {
        invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
        invoice: { findMany: jest.fn().mockResolvedValue([]) },
        creditNote: { findMany: jest.fn().mockResolvedValue([]) },
        inventoryTransaction: { findMany },
        vendorCreditNote: { findMany: jest.fn().mockResolvedValue([]) },
        site: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchase: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchasePayment: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleTradeInRevaluation: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleLedgerEntry: { findMany: jest.fn().mockResolvedValue([]) },
        payment: { findMany: jest.fn().mockResolvedValue([]) },
        invoiceWriteOff: { findMany: jest.fn().mockResolvedValue([]) },
        purchaseInvoice: { findMany: jest.fn().mockResolvedValue([]) },
        legalEntity: { findMany: jest.fn().mockResolvedValue([]) },
        accountingExport: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as PrismaService;

      const candidates = await loadAccountingExportCandidates(
        prismaMock,
        'tenant-1',
        'le-1',
        new Date('2026-12-01T00:00:00.000Z'),
        new Date('2026-12-31T00:00:00.000Z'),
        allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
          stockAdjustmentAccount: '5800',
          stockAdjustmentStockAccount: '3300',
        }),
      );

      expect(candidates[0].date).toBe(expected);
      expect(candidates[0].rows[0].documentDate).toBe(expected);
      expect(findMany.mock.calls[0][0]).toMatchObject({
        where: {
          tenant_id: 'tenant-1',
          OR: [
            {
              posting_date: {
                gte: new Date('2026-12-01T00:00:00.000Z'),
                lt: new Date('2027-01-01T00:00:00.000Z'),
              },
            },
            {
              posting_date: null,
              createdAt: {
                gte: new Date('2026-11-30T23:00:00.000Z'),
                lt: new Date('2026-12-31T23:00:00.000Z'),
              },
            },
          ],
        },
      });
    },
  );

  it('AUT-4893: books a stocktake difference on its posting date and names the count date', async () => {
    const none = { findMany: jest.fn().mockResolvedValue([]) };
    const posted = {
      posting_date: new Date('2026-12-31T00:00:00.000Z'),
      reference_id: 'IV-2026-0001',
    };
    const rows = [
      makeAdjustmentTx({
        ...posted,
        id: 'dated',
        createdAt: new Date('2027-01-05T10:00:00.000Z'),
      }),
      makeAdjustmentTx({
        posting_date: null,
        reference_id: 'IV-2026-0001',
        id: 'reversal',
        reversal_of_transaction_id: 'dated',
        reversal_of: posted,
        createdAt: new Date('2027-01-07T10:00:00.000Z'),
      }),
      makeAdjustmentTx({
        posting_date: null,
        reference_id: 'IV-2026-0001',
        id: 'from-before',
        createdAt: new Date('2027-01-06T10:00:00.000Z'),
      }),
    ];
    const models: Record<string, unknown> = {
      inventoryTransaction: { findMany: jest.fn().mockResolvedValue(rows) },
      inventoryCount: {
        findMany: jest.fn().mockResolvedValue([
          {
            count_number: 'IV-2026-0001',
            effective_date: new Date('2026-12-31T00:00:00.000Z'),
          },
        ]),
      },
    };
    const prismaMock = new Proxy(models, {
      get: (all, name: string) => all[name] ?? none,
    }) as unknown as PrismaService;

    const candidates = await loadAccountingExportCandidates(
      prismaMock,
      'tenant-1',
      'le-1',
      new Date('2026-12-01T00:00:00.000Z'),
      new Date('2026-12-31T00:00:00.000Z'),
      allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {
        stockAdjustmentAccount: '5800',
        stockAdjustmentStockAccount: '3300',
      }),
    );

    expect(
      candidates.map(({ id, date, rows: [row] }) => [
        id,
        date,
        row.documentDate,
        row.bookingText,
      ]),
    ).toEqual([
      [
        'dated',
        '2026-12-31',
        '2026-12-31',
        'Bestand BRK-001 Inventur per 31.12.2026',
      ],
      [
        'from-before',
        '2027-01-06',
        '2027-01-06',
        'Bestand BRK-001 Inventurdifferenz',
      ],
      [
        'reversal',
        '2027-01-07',
        '2027-01-07',
        'Bestand BRK-001 Inventur per 31.12.2026 (Storno)',
      ],
    ]);
  });

  it('AUT-2895: the site scope reads adjustments over the same Vienna days, within the tenant', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prismaMock = {
      accountingExport: { findMany: jest.fn().mockResolvedValue([]) },
      site: { findMany: jest.fn().mockResolvedValue([{ id: 'site-1' }]) },
      invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
      invoice: { findMany: jest.fn().mockResolvedValue([]) },
      creditNote: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryTransaction: { findMany },
      vendorCreditNote: { findMany: jest.fn().mockResolvedValue([]) },
      vehiclePurchase: { findMany: jest.fn().mockResolvedValue([]) },
      vehiclePurchasePayment: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleTradeInRevaluation: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleLedgerEntry: { findMany: jest.fn().mockResolvedValue([]) },
      payment: { findMany: jest.fn().mockResolvedValue([]) },
      invoiceWriteOff: { findMany: jest.fn().mockResolvedValue([]) },
      purchaseInvoice: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;

    await listAccountingExportSites(
      prismaMock,
      'tenant-1',
      'le-1',
      new Date('2026-07-01T00:00:00.000Z'),
      new Date('2026-07-31T00:00:00.000Z'),
    );

    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: {
        tenant_id: 'tenant-1',
        OR: [
          {
            posting_date: {
              gte: new Date('2026-07-01T00:00:00.000Z'),
              lt: new Date('2026-08-01T00:00:00.000Z'),
            },
          },
          {
            posting_date: null,
            createdAt: {
              gte: new Date('2026-06-30T22:00:00.000Z'),
              lt: new Date('2026-07-31T22:00:00.000Z'),
            },
          },
        ],
      },
    });
  });

  it('includes already-exported valued adjustments for DATEV, RZL and BMD and still queries only valued rows (AUT-1102)', async () => {
    const valuedNew = makeAdjustmentTx({
      id: '33333333-3333-4333-8333-333333333333',
      seq: BigInt(301),
    });
    const alreadyExported = makeAdjustmentTx({
      id: '44444444-4444-4444-8444-444444444444',
      seq: BigInt(302),
    });

    const prismaMock = {
      invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
      invoice: { findMany: jest.fn().mockResolvedValue([]) },
      creditNote: { findMany: jest.fn().mockResolvedValue([]) },
      invoiceWriteOff: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryTransaction: {
        findMany: jest.fn().mockResolvedValue([valuedNew, alreadyExported]),
      },
      vendorCreditNote: { findMany: jest.fn().mockResolvedValue([]) },
      site: { findMany: jest.fn().mockResolvedValue([]) },
      vehiclePurchase: { findMany: jest.fn().mockResolvedValue([]) },
      vehiclePurchasePayment: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleTradeInRevaluation: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleLedgerEntry: { findMany: jest.fn().mockResolvedValue([]) },
      payment: { findMany: jest.fn().mockResolvedValue([]) },
      purchaseInvoice: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: { findMany: jest.fn().mockResolvedValue([]) },
      accountingExport: {
        findMany: jest.fn().mockResolvedValue([
          {
            document_manifest: [
              { id: alreadyExported.id, kind: 'STOCK_ADJUSTMENT' },
            ],
          },
        ]),
      },
    } as unknown as PrismaService;

    for (const profileCode of [
      'ACP-DATEV-DE-EUR-1',
      'ACP-RZL-AT-EUR-1',
      'ACP-BMD-AT-EUR-1',
    ]) {
      const candidates = await loadAccountingExportCandidates(
        prismaMock,
        'tenant-1',
        'le-1',
        new Date('2026-03-01T00:00:00.000Z'),
        new Date('2026-03-31T00:00:00.000Z'),
        allocationRulesForProfile(profileCode, {
          stockAdjustmentAccount: '5800',
          stockAdjustmentStockAccount: '3300',
        }),
      );

      expect(candidates.map((candidate) => candidate.id)).toEqual([
        valuedNew.id,
        alreadyExported.id,
      ]);
      expect(candidates[1]).toMatchObject({
        kind: 'STOCK_ADJUSTMENT',
        number: 'BV-302',
        blockers: [],
        rows: [
          expect.objectContaining({
            gross: '20.00',
            tax: '0.00',
            buKey: null,
          }),
        ],
      });
    }

    expect(
      (prismaMock.inventoryTransaction.findMany as jest.Mock).mock.calls[0][0]
        .where,
    ).toMatchObject({
      // AUT-4534: a counter return (positive SALE_ISSUE) is no stock correction.
      type: 'ADJUSTMENT',
      cost_basis: { not: null },
    });
  });

  it.each([
    ['ACP-RZL-AT-EUR-1', 'ZT;104b', 'ZT-104b'],
    ['ACP-RZL-AT-EUR-1', '-105b', '105b'],
    ['ACP-RZL-AT-EUR-1', 'ZT\u2192106', 'ZT-106'],
    ['ACP-DATEV-DE-EUR-1', 'ZT;104b', 'ZT-104b'],
    ['ACP-DATEV-DE-EUR-1', '-105b', '105b'],
    ['ACP-DATEV-DE-EUR-1', 'ZT\u2192106', 'ZT-106'],
  ])(
    'AUT-4884: rewrites the number of an incoming bill the file of %s cannot carry: %s',
    async (profile, vendorInvoiceNumber, numberInFile) => {
      const prismaMock = {
        invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
        invoice: { findMany: jest.fn().mockResolvedValue([]) },
        creditNote: { findMany: jest.fn().mockResolvedValue([]) },
        invoiceWriteOff: { findMany: jest.fn().mockResolvedValue([]) },
        inventoryTransaction: { findMany: jest.fn().mockResolvedValue([]) },
        vendorCreditNote: { findMany: jest.fn().mockResolvedValue([]) },
        site: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchase: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchasePayment: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleTradeInRevaluation: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleLedgerEntry: { findMany: jest.fn().mockResolvedValue([]) },
        payment: { findMany: jest.fn().mockResolvedValue([]) },
        purchaseInvoice: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'pi-1',
              vendor_invoice_number: vendorInvoiceNumber,
              invoice_date: new Date('2026-03-10T00:00:00.000Z'),
              total_amount: new Prisma.Decimal('120.00'),
              vendor: {
                id: 'ven-1',
                name: 'Teile GmbH',
                account_number: '70001',
              },
              lines: [
                {
                  id: 'l-1',
                  quantity: new Prisma.Decimal('1'),
                  unit_price: new Prisma.Decimal('100.00'),
                  tax_rate: new Prisma.Decimal(
                    profile === 'ACP-RZL-AT-EUR-1' ? '20' : '19',
                  ),
                  tax_code: 'DOMESTIC',
                  line_total: new Prisma.Decimal('120.00'),
                  purchase_order_item: null,
                },
              ],
            },
          ]),
        },
        legalEntity: {
          findMany: jest.fn().mockResolvedValue([{ id: 'le-1' }]),
        },
        accountingExport: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as PrismaService;

      const candidates = await loadAccountingExportCandidates(
        prismaMock,
        'tenant-1',
        'le-1',
        new Date('2026-03-01T00:00:00.000Z'),
        new Date('2026-03-31T00:00:00.000Z'),
        {
          ...(profile === 'ACP-RZL-AT-EUR-1'
            ? buildRzlAllocationRules({ vat20: '20', vat13: '13', vat10: '10' })
            : buildDatevAllocationRules()),
          supportsPurchaseInvoices: true,
          purchaseExpenseAccount: '3400',
        },
      );

      expect(candidates).toHaveLength(1);
      expect(candidates[0]).toMatchObject({
        number: vendorInvoiceNumber,
        numberInFile,
        blockers: [],
        rows: [
          { documentNumber: numberInFile, bookingText: `ER ${numberInFile}` },
        ],
      });
    },
  );

  it.each([
    {
      profile: 'ACP-BMD-AT-EUR-1',
      sku: 'ÖL-5W30',
    },
    { profile: 'ACP-DATEV-DE-EUR-1', sku: 'ABC-\u0141' },
    { profile: 'ACP-RZL-AT-EUR-1', sku: 'ABC-\u0141' },
  ])(
    'AUT-2226: blocks a stock adjustment whose item text is not writable for $profile',
    async ({ profile, sku }) => {
      const tx = makeAdjustmentTx({ item: { sku, name: 'Oil' } });
      const prismaMock = {
        invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
        invoice: { findMany: jest.fn().mockResolvedValue([]) },
        creditNote: { findMany: jest.fn().mockResolvedValue([]) },
        invoiceWriteOff: { findMany: jest.fn().mockResolvedValue([]) },
        inventoryTransaction: { findMany: jest.fn().mockResolvedValue([tx]) },
        vendorCreditNote: { findMany: jest.fn().mockResolvedValue([]) },
        site: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchase: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchasePayment: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleTradeInRevaluation: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleLedgerEntry: { findMany: jest.fn().mockResolvedValue([]) },
        payment: { findMany: jest.fn().mockResolvedValue([]) },
        purchaseInvoice: { findMany: jest.fn().mockResolvedValue([]) },
        legalEntity: { findMany: jest.fn().mockResolvedValue([]) },
        accountingExport: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as PrismaService;

      const candidates = await loadAccountingExportCandidates(
        prismaMock,
        'tenant-1',
        'le-1',
        new Date('2026-03-01T00:00:00.000Z'),
        new Date('2026-03-31T00:00:00.000Z'),
        allocationRulesForProfile(profile, {
          stockAdjustmentAccount: '5800',
          stockAdjustmentStockAccount: '3300',
        }),
      );

      expect(candidates).toHaveLength(1);
      expect(candidates[0]).toMatchObject({
        kind: 'STOCK_ADJUSTMENT',
        rows: [],
        blockers: [
          {
            code: 'ACCOUNTING_MAPPING_INCOMPLETE',
            documentId: tx.id,
            documentKind: 'STOCK_ADJUSTMENT',
            documentNumber: 'BV-101',
            message:
              'Booking text of BV-101 cannot be written to the export file.',
          },
        ],
      });
    },
  );
});
