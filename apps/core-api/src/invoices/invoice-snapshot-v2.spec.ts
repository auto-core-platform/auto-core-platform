import { describe, expect, it, vi } from 'vitest';
import {
  CustomerType,
  DiscountType,
  InvoiceLineKind,
  InvoiceStatus,
  InvoiceTaxMode,
  LegalEntityCountry,
  Prisma,
  RksvMode,
} from '@prisma/client';
import {
  buildInvoiceSnapshotV2,
  computeStandardInvoiceTotals,
  coreTax,
} from './invoice-snapshot-v2.js';
import { allocateCreditLineAmounts } from '../credit-notes/credit-note-allocation.js';
import { assertCreditWithinInvoiceTotals } from '../credit-notes/credit-note-limits.js';
import {
  applyOriginalLineSigns,
  buildCreditNoteLineSnapshot,
  computeCreditNoteTaxSummary,
  extractOriginalLineSnapshots,
} from '../credit-notes/credit-note-snapshot.js';
import {
  downPaymentLines,
  splitByRate,
  splitRest,
  totalsByRate,
  type DownPaymentPart,
} from '../down-payments/down-payment-amount.js';
import { withAltteilVatLines } from './core-lines.js';
import { billedInvoiceLines } from './invoice-creation.helpers.js';
import { InvoiceSnapshotCommitService } from './invoice-snapshot-commit.service.js';
import { resolveInvoicePdfCopy } from './invoice-pdf-copy.js';
import { invoiceText } from './invoice-pdf.spec.support.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';
import { isInvoiceSnapshotV2 } from './invoice-snapshot-v2.validation.js';
import { customerRow } from './invoice-fixtures.spec.support.js';
import type { ResolvedAccountingAllocation } from '../finance/accounting-profile/accounting-profile.types.js';

const allocation = (
  overrides: Partial<ResolvedAccountingAllocation> = {},
): ResolvedAccountingAllocation => ({
  profileCode: 'ACP-DATEV-DE-EUR-1',
  profileVersion: 1,
  sourceCategoryKey: 'manual_line',
  sourceCategoryLabel: 'Manual invoice lines',
  revenueAccount: '8400',
  debtorAccount: '1000',
  taxMode: 'STANDARD',
  taxRate: '20.00',
  taxTreatment: 'automatic',
  buKey: null,
  countryIso: 'AT',
  currency: 'EUR',
  ...overrides,
});

describe('buildInvoiceSnapshotV2', () => {
  const seller = {
    id: 'le-1',
    tenant_id: 'tenant-1',
    name: 'E2E GmbH',
    country_iso: 'AT' as const,
    is_active: true,
    address_street: 'Hauptstraße 1',
    address_line2: null,
    address_zip: '1010',
    address_city: 'Wien',
    tax_number: null,
    vat_id: 'ATU12345678',
    iban: null,
    bic: null,
    bank_name: null,
    email: null,
    phone: null,
    registration_number: null,
    private_owner: false,
    seller_contact_name: null,
    electronic_address: null,
    electronic_address_scheme: null,
    payment_means_code: null,
    registration_court: null,
    representatives: null,
    payment_terms_days: 14,
    payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
    shop_supplies_enabled: false,
    shop_supplies_percent: null,
    shop_supplies_base: 'BOTH' as const,
    shop_supplies_cap_net: null,
    shop_supplies_revenue_group: null,
    loaner_driver_retention_months: null,
    small_amount_invoice_limit: null,
    rksv_mode: RksvMode.OFF,
    vat_taxation: null,
    at_core_value_taxation: false,
    freight_in_inventory_cost: true,
    print_service_advisor: false,
    repair_order_requirement: 'REMIND' as const,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const customer = customerRow({
    id: 'cust-1',
    type: CustomerType.PRIVATE,
    first_name: 'Max',
    last_name: 'Mustermann',
    email: 'max@example.com',
    phone: null,
    vat_id: null,
    address_street: 'Kundenstraße 2',
    address_city: 'Wien',
    address_zip: '1020',
    address_country: 'AT',
    company_name: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  it('embeds frozen document locale metadata on new v2 snapshots', () => {
    const snapshot = buildInvoiceSnapshotV2({
      invoice: buildInvoice(),
      seller,
      siteId: 'site-1',
      legalEntityId: seller.id,
      lineAllocations: [buildLineAllocation()],
      documentLocale: 'en',
    });
    expect(snapshot.document_locale).toBe('en');
    expect(snapshot.format_locale).toBe('de-AT');
    expect(snapshot.translation_bundle_version).toBeTruthy();
  });

  it('AUT-1168: freezes salutation fields only when set, and a later customer edit does not change the snapshot', () => {
    const build = (row: typeof customer) =>
      buildInvoiceSnapshotV2({
        invoice: buildInvoice({ customer: row }),
        seller,
        siteId: 'site-1',
        legalEntityId: seller.id,
        lineAllocations: [buildLineAllocation()],
        documentLocale: 'de',
      });
    const plain = build(customer);
    expect(plain.customer).not.toHaveProperty('salutation');
    expect(plain.customer).not.toHaveProperty('title');

    const edited = {
      ...customer,
      salutation: 'MR' as const,
      title: 'Dr.',
      title_suffix: 'BSc',
    };
    const frozen = build(edited);
    expect(frozen.customer).toMatchObject({
      salutation: 'MR',
      title: 'Dr.',
      title_suffix: 'BSc',
    });
    const stored = JSON.stringify(frozen);
    edited.title = 'Prof.';
    expect(JSON.stringify(frozen)).toBe(stored);
  });

  it('freezes seller, ownership and accounting allocation on v2 snapshot', () => {
    const snapshot = buildInvoiceSnapshotV2({
      invoice: {
        id: 'inv-1',
        tenant_id: 'tenant-1',
        invoice_number: 'RE-2026-0001',
        draft_number: 'RE-D-1',
        draft_number_seq: 1,
        customer_id: customer.id,
        vehicle_id: null,
        sales_order_id: 'so-1',
        workshop_order_id: null,
        vehicle_sale_id: null,
        site_id: 'site-1',
        legal_entity_id: seller.id,
        tax_mode: InvoiceTaxMode.STANDARD,
        cost_bearer: 'CUSTOMER' as const,
        warranty_claim_id: null,
        claim_group: null,
        discount_source_invoice_id: null,
        status: InvoiceStatus.FINALIZED,
        date: new Date('2026-09-20T10:00:00.000Z'),
        date_day: new Date('2026-09-20T00:00:00.000Z'),
        due_date: new Date('2026-10-04T10:00:00.000Z'),
        due_date_manual: false,
        billing_round: 0,
        show_parts_discount: null,
        non_revenue_total: new Prisma.Decimal(0),
        fully_credited_at: null,
        tax_case: 'DOMESTIC',
        tax_case_evidence: null,
        supply_date_from: new Date('2026-09-20T00:00:00.000Z'),
        supply_date_to: new Date('2026-09-20T00:00:00.000Z'),
        currency: 'EUR',
        global_discount_type: null,
        global_discount_value: null,
        global_discount_target_gross: null,
        total_net: new Prisma.Decimal('100.00'),
        total_tax: new Prisma.Decimal('20.00'),
        total_gross: new Prisma.Decimal('120.00'),
        notes: null,
        internal_notes: null,
        snapshot: null,
        pdf_storage_bucket: null,
        pdf_storage_key: null,
        pdf_generated_at: null,
        pdf_generation_error: null,
        pdf_archive_bucket: null,
        pdf_archive_key: null,
        pdf_archive_generation: null,
        pdf_archive_sha256: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        items: [
          {
            id: 'line-1',
            tenant_id: 'tenant-1',
            invoice_id: 'inv-1',
            catalog_item_id: null,
            workshop_task_line_item_id: null,
            is_shop_supplies: false,
            is_free_of_charge: false,
            non_revenue: null,
            nova_details: null,
            price_source: null,
            price_group_code: null,
            price_rule_id: null,
            price_rule_name: null,
            discount_overridden: false,
            warranty_claim_id: null,
            is_fixed_price: false,
            order_discount_type: null,
            order_discount_value: null,
            priced_at: null,
            position: 0,
            description: 'Service',
            quantity: new Prisma.Decimal('1.000'),
            unit_price: new Prisma.Decimal('100.00'),
            gross_unit_price: null,
            tax_rate: new Prisma.Decimal('20.00'),
            tax_reason: null,
            line_discount_type: null,
            line_discount_value: null,
            line_discount_gross: null,
            line_total: new Prisma.Decimal('100.00'),
            revenue_group_name: 'Sales',
            revenue_group_id: null,
            accounting_snapshot: null,
            line_kind: null,
            linked_line_id: null,
            core_value_net: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
        customer,
        vehicle: null,
      },
      seller,
      siteId: 'site-1',
      legalEntityId: seller.id,
      lineAllocations: [
        {
          id: 'line-1',
          description: 'Service',
          quantity: new Prisma.Decimal('1.000'),
          unitPrice: new Prisma.Decimal('100.00'),
          taxRate: new Prisma.Decimal('20.00'),
          lineDiscountType: null,
          lineDiscountValue: null,
          revenueGroupName: 'Sales',
          accountingAllocation: allocation(),
        },
      ],
      committedAt: new Date('2026-09-20T12:00:00.000Z'),
    });

    expect(snapshot.schema_version).toBe(2);
    expect(snapshot.site_id).toBe('site-1');
    expect(snapshot.legal_entity_id).toBe(seller.id);
    expect(snapshot.seller.name).toBe('E2E GmbH');
    expect(snapshot.items[0].accounting_allocation.revenueAccount).toBe('8400');
    expect(snapshot.tax_breakdown[0].gross).toBe('120.00');
  });

  it('aggregates multi-rate lines into sorted tax_breakdown buckets', () => {
    const snapshot = buildInvoiceSnapshotV2({
      invoice: buildInvoice({
        total_net: new Prisma.Decimal('300.00'),
        total_tax: new Prisma.Decimal('59.00'),
        total_gross: new Prisma.Decimal('359.00'),
      }),
      seller,
      siteId: 'site-1',
      legalEntityId: seller.id,
      lineAllocations: [
        buildLineAllocation({
          id: 'line-20',
          unitPrice: new Prisma.Decimal('200.00'),
          taxRate: new Prisma.Decimal('20.00'),
        }),
        buildLineAllocation({
          id: 'line-19',
          unitPrice: new Prisma.Decimal('100.00'),
          taxRate: new Prisma.Decimal('19.00'),
        }),
      ],
    });

    expect(snapshot.tax_breakdown).toEqual([
      { rate: '19.00', net: '100.00', tax: '19.00', gross: '119.00' },
      { rate: '20.00', net: '200.00', tax: '40.00', gross: '240.00' },
    ]);
    expect(snapshot.total_gross).toBe('359.00');
  });

  it('applies line and global discounts before tax_breakdown allocation', () => {
    const snapshot = buildInvoiceSnapshotV2({
      invoice: buildInvoice({
        global_discount_type: DiscountType.PERCENTAGE,
        global_discount_value: new Prisma.Decimal('10.00'),
        global_discount_target_gross: null,
        total_net: new Prisma.Decimal('81.00'),
        total_tax: new Prisma.Decimal('16.20'),
        total_gross: new Prisma.Decimal('97.20'),
      }),
      seller,
      siteId: 'site-1',
      legalEntityId: seller.id,
      lineAllocations: [
        buildLineAllocation({
          id: 'line-1',
          unitPrice: new Prisma.Decimal('100.00'),
          taxRate: new Prisma.Decimal('20.00'),
          lineDiscountType: DiscountType.PERCENTAGE,
          lineDiscountValue: new Prisma.Decimal('10.00'),
        }),
      ],
    });

    expect(snapshot.items.map((item) => item.position)).toEqual(
      snapshot.items.map((_, index) => index),
    );
    expect(snapshot.items[0].net).toBe('81.00');
    expect(snapshot.items[0].tax).toBe('16.20');
    expect(snapshot.tax_breakdown).toEqual([
      { rate: '20.00', net: '81.00', tax: '16.20', gross: '97.20' },
    ]);
  });

  // AUT-1087 Scenario 1: 3 lines at 20% whose per-line rounded VAT differs from per-rate VAT by >= 0.01 EUR
  it('AUT-1087 S1: computes VAT per tax rate on summed net (half-up) and keeps line VAT informational', () => {
    const lineAllocations = [
      buildLineAllocation({
        id: 'line-1',
        unitPrice: new Prisma.Decimal('10.02'),
        taxRate: new Prisma.Decimal('20.00'),
      }),
      buildLineAllocation({
        id: 'line-2',
        unitPrice: new Prisma.Decimal('10.02'),
        taxRate: new Prisma.Decimal('20.00'),
      }),
      buildLineAllocation({
        id: 'line-3',
        unitPrice: new Prisma.Decimal('10.02'),
        taxRate: new Prisma.Decimal('20.00'),
      }),
    ];

    const snapshot = buildInvoiceSnapshotV2({
      invoice: buildInvoice(),
      seller,
      siteId: 'site-1',
      legalEntityId: seller.id,
      lineAllocations,
    });

    // Informational line VAT: 10.02 * 20% = 2.004 -> 2.00 per line (sum 6.00)
    expect(snapshot.items.map((item) => item.tax)).toEqual([
      '2.00',
      '2.00',
      '2.00',
    ]);
    // Per-rate VAT: half-up(30.06 * 20%) = half-up(6.012) = 6.01
    expect(snapshot.tax_breakdown).toEqual([
      { rate: '20.00', net: '30.06', tax: '6.01', gross: '36.07' },
    ]);
    expect(snapshot.total_net).toBe('30.06');
    expect(snapshot.total_tax).toBe('6.01');
    expect(snapshot.total_gross).toBe('36.07');

    const totals = computeStandardInvoiceTotals(lineAllocations);
    expect(totals.totalNet.toFixed(2)).toBe('30.06');
    expect(totals.totalTax.toFixed(2)).toBe('6.01');
    expect(totals.totalGross.toFixed(2)).toBe('36.07');
  });

  // AUT-1087 Scenario 2: lines at 20% and 10% produce one row per rate and VAT total is their sum
  it('AUT-1087 S2: computes per-rate tax_breakdown for 20% and 10% and sums rate taxes', () => {
    const lineAllocations = [
      buildLineAllocation({
        id: 'line-20-1',
        unitPrice: new Prisma.Decimal('10.02'),
        taxRate: new Prisma.Decimal('20.00'),
      }),
      buildLineAllocation({
        id: 'line-20-2',
        unitPrice: new Prisma.Decimal('10.02'),
        taxRate: new Prisma.Decimal('20.00'),
      }),
      buildLineAllocation({
        id: 'line-20-3',
        unitPrice: new Prisma.Decimal('10.02'),
        taxRate: new Prisma.Decimal('20.00'),
      }),
      buildLineAllocation({
        id: 'line-10-1',
        unitPrice: new Prisma.Decimal('10.04'),
        taxRate: new Prisma.Decimal('10.00'),
      }),
      buildLineAllocation({
        id: 'line-10-2',
        unitPrice: new Prisma.Decimal('10.04'),
        taxRate: new Prisma.Decimal('10.00'),
      }),
      buildLineAllocation({
        id: 'line-10-3',
        unitPrice: new Prisma.Decimal('10.04'),
        taxRate: new Prisma.Decimal('10.00'),
      }),
    ];

    const snapshot = buildInvoiceSnapshotV2({
      invoice: buildInvoice(),
      seller,
      siteId: 'site-1',
      legalEntityId: seller.id,
      lineAllocations,
    });

    expect(snapshot.tax_breakdown).toEqual([
      { rate: '10.00', net: '30.12', tax: '3.01', gross: '33.13' },
      { rate: '20.00', net: '30.06', tax: '6.01', gross: '36.07' },
    ]);
    expect(snapshot.total_net).toBe('60.18');
    expect(snapshot.total_tax).toBe('9.02');
    expect(snapshot.total_gross).toBe('69.20');
  });

  // AUT-1087 Anti-criterion 1: Decimal arithmetic only, no float rounding drift (1.005 * 100 = 100.49999999999999 in IEEE 754)
  it('AUT-1087 Anti-criterion 1: uses exact Decimal half-up rounding where binary float fails', () => {
    const lineAllocations = [
      buildLineAllocation({
        id: 'line-float-1',
        quantity: new Prisma.Decimal('1.000'),
        unitPrice: new Prisma.Decimal('3.35'),
        taxRate: new Prisma.Decimal('10.00'),
      }),
      buildLineAllocation({
        id: 'line-float-2',
        quantity: new Prisma.Decimal('1.000'),
        unitPrice: new Prisma.Decimal('3.35'),
        taxRate: new Prisma.Decimal('10.00'),
      }),
      buildLineAllocation({
        id: 'line-float-3',
        quantity: new Prisma.Decimal('1.000'),
        unitPrice: new Prisma.Decimal('3.35'),
        taxRate: new Prisma.Decimal('10.00'),
      }),
    ];

    // Combined net = 10.05 -> 10% = 1.005 -> Decimal half-up = 1.01 (float Math.round gives 1.00)
    const totals = computeStandardInvoiceTotals(lineAllocations);
    expect(totals.totalNet.toFixed(2)).toBe('10.05');
    expect(totals.totalTax.toFixed(2)).toBe('1.01');
  });

  it('freezes margin metadata without exposing it in customer-facing item fields', () => {
    const snapshot = buildInvoiceSnapshotV2({
      invoice: buildInvoice({
        tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
        total_net: new Prisma.Decimal('0.00'),
        total_tax: new Prisma.Decimal('0.00'),
        total_gross: new Prisma.Decimal('15000.00'),
      }),
      seller,
      siteId: 'site-1',
      legalEntityId: seller.id,
      lineAllocations: [
        buildLineAllocation({
          id: 'line-margin',
          description: '2020 VW Golf VIN WVWZZZ1234567890',
          unitPrice: new Prisma.Decimal('15000.00'),
          taxRate: new Prisma.Decimal('20.00'),
          revenueGroupName: 'Vehicle used (margin)',
        }),
      ],
      margin: {
        cost_basis: '12000.00',
        margin_tax: '500.00',
        tax_rate: '20.00',
        calculation_profile: 'vehicle-margin-v1',
      },
    });

    expect(snapshot.margin).toEqual({
      cost_basis: '12000.00',
      margin_tax: '500.00',
      tax_rate: '20.00',
      calculation_profile: 'vehicle-margin-v1',
    });
    expect(snapshot.tax_mode).toBe(InvoiceTaxMode.MARGIN_SCHEME);
    expect(snapshot.tax_breakdown).toEqual([]);
    expect(snapshot.items[0]?.tax).toBe('0.00');
    expect(snapshot.items[0]?.gross).toBe('15000.00');
    expect(snapshot.total_gross).toBe('15000.00');
    expect(snapshot.total_tax).toBe('0.00');
    expect(JSON.stringify(snapshot.items)).not.toContain('3000.00');
    expect(JSON.stringify(snapshot.items)).not.toContain('18000.00');
  });

  it('rejects margin-scheme snapshots when seller country is unsupported', () => {
    // Deliberately outside LegalEntityCountry: the builder must reject it.
    const unsupportedCountry: string = 'CH';
    expect(() =>
      buildInvoiceSnapshotV2({
        invoice: buildInvoice({
          tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
          total_gross: new Prisma.Decimal('15000.00'),
        }),
        seller: {
          ...seller,
          country_iso: unsupportedCountry as LegalEntityCountry,
        },
        siteId: 'site-1',
        legalEntityId: seller.id,
        lineAllocations: [buildLineAllocation({ id: 'line-margin' })],
        margin: {
          cost_basis: '12000.00',
          margin_tax: '500.00',
          tax_rate: '20.00',
          calculation_profile: 'vehicle-margin-v1',
        },
      }),
    ).toThrow();
  });

  // AUT-1068 Scenario 2: snapshot day fields use Europe/Vienna calendar, not UTC
  it.each([
    {
      label: 'winter CET (UTC+1) 2027-01-01 00:30 Vienna (23:30 UTC)',
      date: '2026-12-31T23:30:00.000Z',
      dueDate: '2027-01-14T23:30:00.000Z',
      expectedDay: '2027-01-01',
      expectedDueDay: '2027-01-15',
    },
    {
      label: 'summer CEST (UTC+2) 2026-07-16 00:30 Vienna (22:30 UTC)',
      date: '2026-07-15T22:30:00.000Z',
      dueDate: '2026-07-29T22:30:00.000Z',
      expectedDay: '2026-07-16',
      expectedDueDay: '2026-07-30',
    },
  ])(
    'formats date, due_date and supply_date_* on the Europe/Vienna calendar for $label',
    ({ date, dueDate, expectedDay, expectedDueDay }) => {
      const instant = new Date(date);
      const snapshot = buildInvoiceSnapshotV2({
        invoice: buildInvoice({
          date: instant,
          due_date: new Date(dueDate),
          supply_date_from: null,
          supply_date_to: null,
        }),
        seller,
        siteId: 'site-1',
        legalEntityId: seller.id,
        lineAllocations: [buildLineAllocation()],
      });

      expect(snapshot.date).toBe(expectedDay);
      expect(snapshot.due_date).toBe(expectedDueDay);
      expect(snapshot.supply_date_from).toBe(expectedDay);
      expect(snapshot.supply_date_to).toBe(expectedDay);
    },
  );

  // AUT-1609: supply dates saved on the draft reach the issued snapshot
  it.each([
    {
      label: 'a stored period',
      from: '2026-08-28T00:00:00.000Z',
      to: '2026-09-02T00:00:00.000Z',
      expectedFrom: '2026-08-28',
      expectedTo: '2026-09-02',
    },
    {
      label: 'a stored single date without an end',
      from: '2026-08-28T00:00:00.000Z',
      to: null,
      expectedFrom: '2026-08-28',
      expectedTo: '2026-08-28',
    },
  ])(
    'uses the stored supply dates instead of the invoice date for $label',
    ({ from, to, expectedFrom, expectedTo }) => {
      const snapshot = buildInvoiceSnapshotV2({
        invoice: buildInvoice({
          date: new Date('2026-09-21T10:00:00.000Z'),
          supply_date_from: new Date(from),
          supply_date_to: to ? new Date(to) : null,
        }),
        seller,
        siteId: 'site-1',
        legalEntityId: seller.id,
        lineAllocations: [buildLineAllocation()],
      });

      expect(snapshot.supply_date_from).toBe(expectedFrom);
      expect(snapshot.supply_date_to).toBe(expectedTo);
    },
  );

  it('prefers customer payment_terms_days over seller payment_terms_days', () => {
    const snapshot = buildInvoiceSnapshotV2({
      invoice: buildInvoice({
        customer: {
          ...buildInvoice().customer,
          payment_terms_days: 30,
        },
      }),
      seller,
      siteId: 'site-1',
      legalEntityId: seller.id,
      lineAllocations: [buildLineAllocation()],
    });

    expect(snapshot.payment_terms.days).toBe(30);
  });

  it('prefers customer payment_terms_text over the seller text', () => {
    const snapshot = buildInvoiceSnapshotV2({
      invoice: buildInvoice({
        customer: {
          ...buildInvoice().customer,
          payment_terms_text: '  Zahlbar sofort ohne Abzug.  ',
        },
      }),
      seller,
      siteId: 'site-1',
      legalEntityId: seller.id,
      lineAllocations: [buildLineAllocation()],
    });

    expect(snapshot.payment_terms.text).toBe('Zahlbar sofort ohne Abzug.');
  });

  it.each([null, '', '   '])(
    'falls back to the seller payment_terms_text when the customer text is %j',
    (customerText) => {
      const snapshot = buildInvoiceSnapshotV2({
        invoice: buildInvoice({
          customer: {
            ...buildInvoice().customer,
            payment_terms_text: customerText,
          },
        }),
        seller,
        siteId: 'site-1',
        legalEntityId: seller.id,
        lineAllocations: [buildLineAllocation()],
      });

      expect(snapshot.payment_terms.text).toBe(seller.payment_terms_text);
    },
  );

  it.each([
    ['de', 14, 'Zahlbar innerhalb von 14 Tagen ohne Abzug.'],
    ['de', 1, 'Zahlbar innerhalb von 1 Tag ohne Abzug.'],
    ['de', 0, 'Zahlbar sofort ohne Abzug.'],
    ['en', 30, 'Payable within 30 days without deduction.'],
    ['en', 1, 'Payable within 1 day without deduction.'],
  ] as const)(
    'AUT-3404: prints the standard text without an own text (%s, %i days)',
    (documentLocale, days, text) => {
      const snapshot = buildInvoiceSnapshotV2({
        invoice: buildInvoice(),
        seller: {
          ...seller,
          payment_terms_days: days,
          payment_terms_text: null,
        },
        siteId: 'site-1',
        legalEntityId: seller.id,
        lineAllocations: [buildLineAllocation()],
        documentLocale,
      });

      expect(snapshot.payment_terms).toEqual({ days, text });
    },
  );

  it.each([
    ['company', 'Netto {tage} Tage.', null],
    ['customer', 'Seller text', 'Netto {Days} Tage.'],
  ])(
    'AUT-3404: fills the day placeholder of the %s text with the days that apply',
    (_source, sellerText, customerText) => {
      const snapshot = buildInvoiceSnapshotV2({
        invoice: buildInvoice({
          customer: {
            ...buildInvoice().customer,
            payment_terms_days: 30,
            payment_terms_text: customerText,
          },
        }),
        seller: { ...seller, payment_terms_text: sellerText },
        siteId: 'site-1',
        legalEntityId: seller.id,
        lineAllocations: [buildLineAllocation()],
      });

      expect(snapshot.payment_terms.text).toBe('Netto 30 Tage.');
    },
  );

  it('keeps 0 customer days as 0 instead of falling back to the seller days', () => {
    const snapshot = buildInvoiceSnapshotV2({
      invoice: buildInvoice({
        customer: { ...buildInvoice().customer, payment_terms_days: 0 },
      }),
      seller,
      siteId: 'site-1',
      legalEntityId: seller.id,
      lineAllocations: [buildLineAllocation()],
    });

    expect(snapshot.payment_terms.days).toBe(0);
  });

  it('throws 422 INVOICE_PAYMENT_TERMS_MISSING when neither customer nor seller has payment terms', () => {
    expect(() =>
      buildInvoiceSnapshotV2({
        invoice: buildInvoice({
          customer: {
            ...buildInvoice().customer,
            payment_terms_days: null,
          },
        }),
        seller: {
          ...seller,
          payment_terms_days: null as unknown as number,
        },
        siteId: 'site-1',
        legalEntityId: seller.id,
        lineAllocations: [buildLineAllocation()],
      }),
    ).toThrow('Payment terms days must be configured');
  });
});

describe('isInvoiceSnapshotV2 branding validation', () => {
  const baseSnapshot = {
    schema_version: 2,
    document_kind: 'INVOICE',
    template_version: 'invoice-pdf-v1',
    site_id: 'site-1',
    legal_entity_id: 'entity-1',
    currency: 'EUR',
    seller: { name: 'Example GmbH' },
    items: [{}],
    tax_breakdown: [],
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
    snapshot_created_at: '2026-09-28T12:00:00.000Z',
  };

  const defaultBranding = {
    schema_version: 1,
    profile_id: null,
    profile_revision: 0,
    preset_id: 'standard-v1',
    renderer_version: 'invoice-brand-v1',
    font_id: 'acp-sans-v1',
    tokens: {
      primary_color: '#111827',
      secondary_color: '#E5E7EB',
      header_band: 'none',
      footer_band: 'none',
      header_text: '',
      footer_text: '',
    },
    logo: null,
    resolved_at: '2026-09-28T12:00:00.000Z',
  };

  const confirmedBranding = {
    ...defaultBranding,
    profile_id: '8f507f3d-40e1-47c9-a451-73a2682c8b17',
    profile_revision: 4,
    tokens: {
      ...defaultBranding.tokens,
      header_text: 'Example GmbH',
    },
    logo: {
      asset_id: '3b825bc1-dcc9-4f2e-91fc-1b9905e6ba2e',
      bucket: 'private-branding',
      key: 'tenant/entity/logo.png',
      generation: '1730000000000000',
      sha256: 'a'.repeat(64),
      mime_type: 'image/png',
      width: 640,
      height: 240,
    },
  };

  it.each([
    ['ACP defaults with revision zero', defaultBranding],
    ['a confirmed profile and exact logo generation', confirmedBranding],
  ])('accepts %s', (_description, branding) => {
    expect(
      isInvoiceSnapshotV2({
        ...baseSnapshot,
        template_version: 'invoice-brand-v1',
        branding,
      }),
    ).toBe(true);
  });

  it.each([
    [
      'malformed nested tokens',
      {
        ...defaultBranding,
        tokens: { ...defaultBranding.tokens, header_band: 'html' },
      },
    ],
    [
      'low-contrast primary color',
      {
        ...defaultBranding,
        tokens: { ...defaultBranding.tokens, primary_color: '#FFFFFF' },
      },
    ],
    [
      'malformed exact logo metadata',
      {
        ...confirmedBranding,
        logo: { ...confirmedBranding.logo, sha256: 'not-a-hash' },
      },
    ],
    [
      'an unknown branding schema version',
      { ...defaultBranding, schema_version: 2 },
    ],
  ])('rejects %s', (_description, branding) => {
    expect(
      isInvoiceSnapshotV2({
        ...baseSnapshot,
        template_version: 'invoice-brand-v1',
        branding,
      }),
    ).toBe(false);
  });

  it('rejects invoice-brand-v1 when its required branding object is absent', () => {
    expect(
      isInvoiceSnapshotV2({
        ...baseSnapshot,
        template_version: 'invoice-brand-v1',
      }),
    ).toBe(false);
  });

  it('continues to accept historical V2 snapshots without branding', () => {
    expect(isInvoiceSnapshotV2(baseSnapshot)).toBe(true);
  });
});

type InvoiceInput = Parameters<typeof buildInvoiceSnapshotV2>[0]['invoice'];

function buildInvoice(overrides: Partial<InvoiceInput> = {}): InvoiceInput {
  return {
    id: 'inv-1',
    tenant_id: 'tenant-1',
    invoice_number: 'RE-2026-0001',
    draft_number: 'RE-D-1',
    draft_number_seq: 1,
    customer_id: 'cust-1',
    vehicle_id: null,
    sales_order_id: 'so-1',
    workshop_order_id: null,
    vehicle_sale_id: null,
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    tax_mode: InvoiceTaxMode.STANDARD,
    cost_bearer: 'CUSTOMER' as const,
    warranty_claim_id: null,
    claim_group: null,
    discount_source_invoice_id: null,
    status: InvoiceStatus.FINALIZED,
    date: new Date('2026-09-20T10:00:00.000Z'),
    date_day: new Date('2026-09-20T00:00:00.000Z'),
    due_date: new Date('2026-10-04T10:00:00.000Z'),
    due_date_manual: false,
    billing_round: 0,
    show_parts_discount: null,
    non_revenue_total: new Prisma.Decimal(0),
    fully_credited_at: null,
    tax_case: 'DOMESTIC',
    tax_case_evidence: null,
    supply_date_from: new Date('2026-09-20T00:00:00.000Z'),
    supply_date_to: new Date('2026-09-20T00:00:00.000Z'),
    currency: 'EUR',
    global_discount_type: null,
    global_discount_value: null,
    global_discount_target_gross: null,
    total_net: new Prisma.Decimal('100.00'),
    total_tax: new Prisma.Decimal('20.00'),
    total_gross: new Prisma.Decimal('120.00'),
    notes: null,
    internal_notes: null,
    snapshot: null,
    pdf_storage_bucket: null,
    pdf_storage_key: null,
    pdf_generated_at: null,
    pdf_generation_error: null,
    pdf_archive_bucket: null,
    pdf_archive_key: null,
    pdf_archive_generation: null,
    pdf_archive_sha256: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    items: [],
    customer: customerRow({
      id: 'cust-1',
      type: CustomerType.PRIVATE,
      first_name: 'Max',
      last_name: 'Mustermann',
      email: 'max@example.com',
      phone: null,
      vat_id: null,
      address_street: 'Kundenstraße 2',
      address_city: 'Wien',
      address_zip: '1020',
      address_country: 'AT',
      company_name: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    vehicle: null,
    ...overrides,
  };
}

function buildLineAllocation(
  overrides: Partial<
    Parameters<typeof buildInvoiceSnapshotV2>[0]['lineAllocations'][number]
  > = {},
) {
  return {
    id: 'line-1',
    description: 'Service',
    quantity: new Prisma.Decimal('1.000'),
    unitPrice: new Prisma.Decimal('100.00'),
    taxRate: new Prisma.Decimal('20.00'),
    lineDiscountType: null,
    lineDiscountValue: null,
    revenueGroupName: 'Sales',
    accountingAllocation: allocation(),
    ...overrides,
  };
}

describe('down payments on the snapshot (AUT-3338)', () => {
  const sellerParty = {
    name: 'E2E GmbH',
    country_iso: 'AT',
    address_street: 'Hauptstraße 1',
    address_zip: '1010',
    address_city: 'Wien',
    vat_id: 'ATU12345678',
    payment_terms_days: 14,
    payment_terms_text: null,
  } as unknown as Parameters<typeof buildInvoiceSnapshotV2>[0]['seller'];
  const build = (
    extra: Partial<Parameters<typeof buildInvoiceSnapshotV2>[0]>,
    lines = [buildLineAllocation()],
    invoice = buildInvoice(),
  ) =>
    buildInvoiceSnapshotV2({
      invoice,
      seller: sellerParty,
      siteId: 'site-1',
      legalEntityId: 'le-1',
      lineAllocations: lines,
      ...extra,
    });

  it('takes a 10 % invoice discount off the goods only, not off the money already paid', () => {
    const snapshot = build(
      {
        downPayments: [
          {
            line_id: 'dp',
            number: 'RE-1',
            date: '2026-09-01',
            net: '1250.00',
            tax: '250.00',
          },
        ],
      },
      [
        buildLineAllocation({
          unitPrice: new Prisma.Decimal('3333.33'),
        }),
        buildLineAllocation({
          id: 'dp',
          unitPrice: new Prisma.Decimal('-1250.00'),
        }),
      ],
      buildInvoice({
        global_discount_type: 'PERCENTAGE',
        global_discount_value: new Prisma.Decimal(10),
        global_discount_target_gross: null,
      }),
    );

    // 4000.00 gross less 10 % is 3600.00, less the 1500.00 paid.
    expect(snapshot.items.map((item) => item.net)).toEqual([
      '3000.00',
      '-1250.00',
    ]);
    expect(snapshot.total_gross).toBe('2100.00');
  });

  const toAllocation = (
    line: {
      unit_price: Prisma.Decimal;
      gross_unit_price: Prisma.Decimal | null;
      core_value_net: Prisma.Decimal | null;
      line_kind: InvoiceLineKind | null;
      tax_rate: Prisma.Decimal;
    },
    id: string,
    sign: 1 | -1,
  ) =>
    buildLineAllocation({
      id,
      unitPrice: line.unit_price.mul(sign),
      grossUnitPrice: line.gross_unit_price?.mul(sign) ?? null,
      coreValueNet: line.core_value_net?.mul(sign) ?? null,
      lineKind: line.line_kind,
      taxRate: line.tax_rate,
    });
  const amountsOf = (snapshot: ReturnType<typeof build>) => ({
    net: snapshot.total_net,
    tax: snapshot.total_tax,
    rounding: snapshot.rounding_amount ?? '0.00',
    gross: snapshot.total_gross,
  });
  const nothingDue = {
    net: '0.00',
    tax: '0.00',
    rounding: '0.00',
    gross: '0.00',
  };

  /** A core line deducted on the final invoice carries its gross as a gross price. */
  function finalInvoice(
    order: ReturnType<typeof buildLineAllocation>[],
    downPayments: ReturnType<typeof downPaymentLines>[],
    totalGross = '0.00',
  ) {
    const deductions = downPayments.flat().map((line, index) => {
      const allocated = toAllocation(line, `dp-${index}`, -1);
      return line.line_kind
        ? {
            ...allocated,
            grossUnitPrice: coreTax(
              line.core_value_net,
              line.tax_rate,
            ).negated(),
          }
        : allocated;
    });
    return build(
      {
        downPayments: deductions.map((line) => ({
          line_id: line.id,
          number: 'RE-1',
          date: '2026-09-01',
          net: '0.00',
          tax: '0.00',
        })),
      },
      [...order, ...deductions],
      buildInvoice({ total_gross: new Prisma.Decimal(totalGross) }),
    );
  }

  /** DE: an exchange part for 500.00 net with an old part worth 50.00, so 604.50 gross. */
  const exchangePartOrder = () =>
    billedInvoiceLines(
      withAltteilVatLines(
        [
          {
            id: 'part',
            line_kind: InvoiceLineKind.PART_EXCHANGE,
            description: 'Lichtmaschine',
            quantity: 1,
            unit_price: 500,
            tax_rate: new Prisma.Decimal(19),
          },
        ],
        { country: 'DE', flatRateFarmer: false },
      ),
    );
  const orderAllocations = (billed: ReturnType<typeof exchangePartOrder>) =>
    billed.map((line) =>
      buildLineAllocation({
        ...line,
        lineKind: line.coreValueNet
          ? InvoiceLineKind.ALTTEIL_VAT
          : InvoiceLineKind.PART_EXCHANGE,
      }),
    );

  it.each([
    ['100 %', '604.50', '0.00', '-9.50'],
    ['30 %', '181.35', '423.15', '-2.85'],
  ])(
    'credits the final invoice of an exchange part in full after a down payment of %s (AUT-4724)',
    (_name, asked, invoiced, deductedVat) => {
      const billed = exchangePartOrder();
      const parts = splitByRate(
        new Prisma.Decimal(asked),
        totalsByRate(billed),
      );
      const snapshot = finalInvoice(
        orderAllocations(billed),
        [downPaymentLines(parts, false)],
        invoiced,
      );
      const originals = extractOriginalLineSnapshots(snapshot);
      const credited = snapshot.items.map((item) =>
        buildCreditNoteLineSnapshot({
          originalItemId: item.id,
          originalSnapshotItem: item,
          ...applyOriginalLineSigns(
            item,
            allocateCreditLineAmounts({
              original: originals.find((line) => line.id === item.id)!,
              creditQuantity: new Prisma.Decimal(1),
              priorCredits: [],
            }),
          ),
        }),
      );
      const summary = computeCreditNoteTaxSummary({
        originalSnapshot: snapshot,
        lineSnapshots: credited,
        isFullCredit: true,
      });

      expect(snapshot.total_gross).toBe(invoiced);
      expect(credited.at(-1)?.tax).toBe(deductedVat);
      expect([
        summary.totalNet.toFixed(2),
        summary.totalTax.toFixed(2),
        summary.totalGross.toFixed(2),
      ]).toEqual([snapshot.total_net, snapshot.total_tax, invoiced]);
      expect(() =>
        assertCreditWithinInvoiceTotals({
          originalSnapshot: snapshot,
          taxBreakdown: summary.taxBreakdown,
          priorCreditTaxBuckets: [],
          totals: { net: summary.totalNet, gross: summary.totalGross },
        }),
      ).not.toThrow();
    },
  );

  it.each([
    ['100 %', ['604.50'], [['500.00', '104.50']]],
    [
      '30 % and the rest',
      ['181.35', '423.15'],
      [
        ['150.00', '31.35'],
        ['350.00', '73.15'],
      ],
    ],
  ])(
    'DE order with an exchange part, down payment of %s: shows the VAT on the old part as VAT (AUT-4724)',
    (_name, asked, documents) => {
      const billed = exchangePartOrder();
      const rates = totalsByRate(billed);
      const taken: DownPaymentPart[] = [];
      const downPayments = asked.map((gross, index) => {
        const amount = new Prisma.Decimal(gross);
        const last = index === asked.length - 1;
        const parts = last
          ? splitRest(rates, taken)!
          : splitByRate(amount, rates);
        taken.push(...parts);
        return downPaymentLines(parts, false);
      });

      downPayments.forEach((downPayment, index) => {
        const snapshot = build(
          { downPaymentDocument: true },
          downPayment.map((line, i) => toAllocation(line, `l-${i}`, 1)),
          buildInvoice(),
        );
        expect(amountsOf(snapshot)).toEqual({
          net: documents[index][0],
          tax: documents[index][1],
          rounding: '0.00',
          gross: asked[index],
        });
      });
      const order = orderAllocations(billed);
      expect(amountsOf(finalInvoice(order, downPayments))).toEqual(nothingDue);
    },
  );

  it('keeps no cent of net when an existing down payment differs by one, in snapshot and invoice row (AUT-4724)', async () => {
    // Two lines of 10.00 gross: 16.66 net on the invoice, 16.67 net on a down payment over 20.00.
    const order = ['a', 'b'].map((id) =>
      buildLineAllocation({
        id,
        unitPrice: new Prisma.Decimal('8.33'),
        grossUnitPrice: new Prisma.Decimal(10),
      }),
    );
    const snapshot = finalInvoice(order, [
      [
        {
          line_kind: null,
          unit_price: new Prisma.Decimal('16.67'),
          gross_unit_price: new Prisma.Decimal(20),
          core_value_net: null,
          tax_rate: new Prisma.Decimal(20),
          line_total: new Prisma.Decimal('16.67'),
          position: 0,
        },
      ],
    ]);

    expect(amountsOf(snapshot)).toEqual(nothingDue);
    // A settled cent is no invoice discount: the document must not print one.
    expect(
      snapshot.items.filter((item) => 'net_before_invoice_discount' in item),
    ).toEqual([]);
    expect(
      toRenderableInvoiceSnapshot(snapshot, 'RE-2', 'inv-1')?.invoice_discount,
    ).toBeUndefined();
    expect(snapshot.items.map((item) => item.net)).toEqual([
      '8.33',
      '8.33',
      '-16.66',
    ]);
    expect(snapshot.tax_breakdown).toEqual([
      expect.objectContaining({ net: '0.00', tax: '0.00', gross: '0.00' }),
    ]);

    const updateMany = vi.fn(async (_args: unknown) => ({ count: 1 }));
    await new InvoiceSnapshotCommitService({} as never).persistV2Snapshot(
      { invoice: { updateMany }, invoiceItem: { updateMany } } as never,
      'tenant-1',
      'inv-1',
      {
        snapshot,
        ownership: { siteId: 'site-1', legalEntityId: 'le-1' },
        dueDate: new Date(),
        supplyFrom: new Date(),
        supplyTo: new Date(),
        logoAssetId: null,
        customerId: 'cust-1',
      },
    );
    const row = updateMany.mock.calls[0][0] as {
      data: Record<'total_net' | 'total_tax' | 'total_gross', Prisma.Decimal>;
    };
    expect([
      row.data.total_net.toFixed(2),
      row.data.total_tax.toFixed(2),
      row.data.total_gross.toFixed(2),
    ]).toEqual(['0.00', '0.00', '0.00']);
  });

  it.each([
    ['rounding of 10 units', '83.33', nothingDue],
    [
      'a real difference',
      '83.90',
      { net: '-0.60', tax: '-0.12', rounding: '0.72', gross: '0.00' },
    ],
  ])(
    'settles %s of net against a down payment over 100.00 (AUT-4724)',
    (_name, downPaymentNet, expected) => {
      // 10 units at 10.00 gross: 83.30 net on the invoice.
      const order = [
        buildLineAllocation({
          id: 'a',
          quantity: new Prisma.Decimal(10),
          unitPrice: new Prisma.Decimal('8.33'),
          grossUnitPrice: new Prisma.Decimal(10),
        }),
      ];
      const snapshot = finalInvoice(order, [
        downPaymentLines(
          [
            {
              rate: new Prisma.Decimal(20),
              gross: new Prisma.Decimal(100),
              net: new Prisma.Decimal(downPaymentNet),
            },
          ],
          false,
        ),
      ]);

      expect(amountsOf(snapshot)).toEqual(expected);
    },
  );

  it.each([
    ['89.90', 2, '-44.96'],
    ['89.90', 6, '-134.88'],
    ['89.97', 2, '-44.98'],
  ])(
    'leaves an exact 100 % down payment as it is with quarter hours at %s, %i lines (AUT-4724)',
    (hourlyRate, count, deducted) => {
      const order = Array.from({ length: count }, (_, index) =>
        buildLineAllocation({
          id: `h-${index}`,
          quantity: new Prisma.Decimal('0.25'),
          unitPrice: new Prisma.Decimal(hourlyRate),
        }),
      );
      const snapshot = finalInvoice(order, [
        downPaymentLines(splitRest(totalsByRate(order), [])!, false),
      ]);

      expect(amountsOf(snapshot)).toEqual(nothingDue);
      expect(snapshot.items.at(-1)?.net).toBe(deducted);
    },
  );

  it.each([
    ['de', 'STANDARD', 'Anzahlungsrechnung'],
    ['en', 'STANDARD', 'Down payment invoice'],
    ['de', 'MARGIN_SCHEME', 'Anzahlung'],
    ['en', 'MARGIN_SCHEME', 'Down payment'],
  ] as const)(
    'titles a down payment document in %s, %s',
    (documentLocale, taxMode, title) => {
      const snapshot = build({ downPaymentDocument: true, documentLocale });

      expect(
        resolveInvoicePdfCopy({ ...snapshot, tax_mode: taxMode } as never)
          .title,
      ).toBe(title);
    },
  );
});

describe('invoice discount on the printed invoice (AUT-3334)', () => {
  const seller = {
    name: 'E2E GmbH',
    country_iso: 'AT',
    address_street: 'Hauptstraße 1',
    address_zip: '1010',
    address_city: 'Wien',
    vat_id: 'ATU12345678',
    payment_terms_days: 14,
    payment_terms_text: null,
  } as unknown as Parameters<typeof buildInvoiceSnapshotV2>[0]['seller'];
  const d = (value: string) => new Prisma.Decimal(value);
  /** The two lines of the ticket: 1 × 80 less 5.00, and 4 × 120.55 less 7.5 %. */
  const lines = (secondRate = '20.00') => [
    buildLineAllocation({
      id: 'l1',
      description: 'Filter',
      unitPrice: d('80.00'),
      lineDiscountType: DiscountType.FLAT_AMOUNT,
      lineDiscountValue: d('5.00'),
    }),
    buildLineAllocation({
      id: 'l2',
      description: 'Arbeit',
      quantity: d('4'),
      unitPrice: d('120.55'),
      taxRate: d(secondRate),
      lineDiscountType: DiscountType.PERCENTAGE,
      lineDiscountValue: d('7.5'),
    }),
  ];
  const freeze = (globalDiscount: string | null, secondRate?: string) =>
    buildInvoiceSnapshotV2({
      invoice: buildInvoice({
        global_discount_type: globalDiscount ? DiscountType.FLAT_AMOUNT : null,
        global_discount_value: globalDiscount ? d(globalDiscount) : null,
        global_discount_target_gross: null,
      }),
      seller,
      siteId: 'site-1',
      legalEntityId: 'le-1',
      lineAllocations: lines(secondRate),
      documentLocale: 'de',
    });
  const render = (snapshot: unknown, showDiscount = false) =>
    toRenderableInvoiceSnapshot(snapshot, 'RE-2026-0121', 'inv-1', {
      showDiscount,
    })!;
  const print = (snapshot: unknown) =>
    invoiceText(render(snapshot)).replace(/\u00a0/g, ' ');

  it('WHEN the invoice has an invoice discount THEN each line shows only its own discount and the discount is its own row above the net', () => {
    const snapshot = freeze('33.33');
    const text = print(snapshot);

    expect(render(snapshot).items.map((item) => item.line_total)).toEqual([
      '75.00',
      '446.03',
    ]);
    expect(text).toMatch(
      /Zwischensumme:? € 521,03 Rabatt auf die Rechnung:? -€ 33,33/,
    );
    expect(text.indexOf('Rabatt auf die Rechnung')).toBeLessThan(
      text.indexOf('Netto:'),
    );
    // One rate: the VAT row needs no share of its own.
    expect(text).toContain('20 % USt (Netto € 487,70)');
    // AC 3: net, VAT and gross as before.
    expect(snapshot).toMatchObject({
      total_net: '487.70',
      total_tax: '97.54',
      total_gross: '585.24',
    });
    expect(snapshot.items.map((item) => item.net)).toEqual(['70.20', '417.50']);
  });

  it('WHEN the lines have different VAT rates THEN each VAT row names its share of the invoice discount', () => {
    const text = print(freeze('33.33', '10.00'));

    expect(text).toContain('10 % USt (Netto € 417,50, Rabatt -€ 28,53)');
    expect(text).toContain('20 % USt (Netto € 70,20, Rabatt -€ 4,80)');
  });

  it('WHEN there is no invoice discount THEN the snapshot and the document carry nothing new', () => {
    const snapshot = freeze(null);

    expect(JSON.stringify(snapshot)).not.toContain('before_invoice_discount');
    expect(print(snapshot)).not.toContain('Zwischensumme');
  });

  it('WHEN an invoice was issued before this change THEN it prints as issued', () => {
    const snapshot = freeze('33.33');
    const issuedBefore = {
      ...snapshot,
      items: snapshot.items.map(
        ({ net_before_invoice_discount: _added, ...item }) => item,
      ),
    };

    expect(render(issuedBefore).items.map((item) => item.line_total)).toEqual([
      '70.20',
      '417.50',
    ]);
    expect(print(issuedBefore)).not.toContain('Zwischensumme');
  });

  it('WHEN the PDF is the hybrid e-invoice THEN its line totals stay those of the XML', () => {
    const hybrid = render(freeze('33.33'), true);

    expect(hybrid.items.map((item) => item.line_total)).toEqual([
      '70.20',
      '417.50',
    ]);
    expect(hybrid).not.toHaveProperty('invoice_discount');
  });
});
