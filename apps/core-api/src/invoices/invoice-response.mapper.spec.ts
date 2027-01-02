import { describe, expect, it } from 'vitest';
import {
  CreditNoteStatus,
  InvoiceStatus,
  InvoiceTaxMode,
  PaymentStatus,
} from '@prisma/client';
import { omitInvoiceSnapshot } from './invoice-response.mapper.js';
import { MARGIN_SCHEME_LEGAL_NOTES } from './margin-scheme-legal-notes.js';

const marginV2SnapshotBase = {
  schema_version: 2,
  document_kind: 'INVOICE',
  template_version: 'invoice-pdf-v1',
  country_profile_version: 'legal-invoicing-v1',
  site_id: 'site-1',
  legal_entity_id: 'le-1',
  currency: 'EUR',
  customer: {
    type: 'PRIVATE',
    company_name: null,
    first_name: 'Max',
    last_name: 'Mustermann',
    email: null,
    phone: null,
    vat_id: null,
    address_street: 'Kundenstraße 2',
    address_city: 'Berlin',
    address_zip: '10117',
    address_country: 'DE',
  },
  vehicle: null,
  date: '2026-09-20',
  due_date: '2026-10-04',
  supply_date_from: '2026-09-20',
  supply_date_to: '2026-09-20',
  payment_terms: { days: 14, text: '14 Tage netto' },
  items: [
    {
      id: 'line-1',
      description: 'Used vehicle',
      quantity: '1.000',
      unit_price: '15000.00',
      tax_rate: '0.00',
      line_discount_type: null,
      line_discount_value: null,
      net: '15000.00',
      tax: '0.00',
      gross: '15000.00',
      revenue_group_name: 'Vehicle used (margin)',
      accounting_allocation: null,
    },
  ],
  tax_breakdown: [],
  total_net: '15000.00',
  total_tax: '0.00',
  total_gross: '15000.00',
  notes: null,
  tax_mode: 'MARGIN_SCHEME',
  snapshot_created_at: '2026-09-20T12:00:00.000Z',
};

describe('omitInvoiceSnapshot', () => {
  it.each(['DRAFT', 'ISSUED'] as const)(
    'keeps the intake snapshot of the order out of a %s answer (AUT-3915)',
    (status) => {
      const invoice = {
        id: 'invoice-1',
        status,
        snapshot: null,
        workshop_order: { id: 'order-1', intake_snapshot: { order: {} } },
      };
      expect(omitInvoiceSnapshot(invoice)).toHaveProperty('workshop_order', {
        id: 'order-1',
      });
    },
  );

  it('exposes issued rounding separately while keeping the invoice snapshot private', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-rounded',
      status: 'ISSUED',
      snapshot: {
        ...marginV2SnapshotBase,
        seller: { name: 'Garage GmbH' },
        tax_mode: 'STANDARD',
        rounding_amount: '0.01',
      },
    });
    expect(response).toEqual({
      id: 'invoice-rounded',
      status: 'ISSUED',
      rounding_amount: '0.01',
      payment_terms: { days: 14, text: '14 Tage netto' },
    });
  });

  it('does not expose private snapshot data in an API response', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-1',
      status: 'FINALIZED',
      snapshot: {
        branding: {
          logo: {
            bucket: 'private-bucket',
            key: 'private/object.png',
            generation: '123',
          },
        },
      },
    });

    expect(response).toEqual({ id: 'invoice-1', status: 'FINALIZED' });
    expect(JSON.stringify(response)).not.toContain('private-bucket');
    expect(JSON.stringify(response)).not.toContain('private/object.png');
  });

  it('does not expose archive or legacy storage locators in an API response', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-1',
      status: 'ISSUED',
      snapshot: { private: 'snapshot-value' },
      pdf_archive_bucket: 'private-archive-bucket',
      pdf_archive_key: 'private/archive/key.pdf',
      pdf_archive_generation: 'private-generation',
      pdf_archive_sha256: 'private-hash',
      pdf_storage_bucket: 'private-legacy-bucket',
      pdf_storage_key: 'private/legacy/key.pdf',
    });

    const serialized = JSON.stringify(response);
    expect(response).toEqual({ id: 'invoice-1', status: 'ISSUED' });
    expect(serialized).not.toContain('snapshot');
    expect(serialized).not.toContain('private-archive-bucket');
    expect(serialized).not.toContain('private/archive/key.pdf');
    expect(serialized).not.toContain('private-generation');
    expect(serialized).not.toContain('private-hash');
    expect(serialized).not.toContain('private-legacy-bucket');
    expect(serialized).not.toContain('private/legacy/key.pdf');
  });

  it('adds DE margin_scheme_legal_note from v2 snapshot seller country only', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-de-margin',
      tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
      snapshot: {
        ...marginV2SnapshotBase,
        seller: {
          name: 'Example GmbH',
          country_iso: 'DE',
          address_street: 'Hauptstraße 1',
          address_line2: null,
          address_zip: '10115',
          address_city: 'Berlin',
          tax_number: '27/123/45678',
          vat_id: 'DE123456789',
          iban: null,
          bic: null,
          bank_name: null,
          email: null,
          phone: null,
          registration_number: null,
          registration_court: null,
          representatives: null,
        },
      },
    });

    expect(response.margin_scheme_legal_note).toBe(
      MARGIN_SCHEME_LEGAL_NOTES.DE,
    );
    expect(response.margin_scheme_legal_note).toContain('§ 25a UStG');
    expect(response.margin_scheme_legal_note).not.toContain('§ 24 UStG');
  });

  it('adds AT margin_scheme_legal_note from v2 snapshot seller country only', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-at-margin',
      tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
      snapshot: {
        ...marginV2SnapshotBase,
        seller: {
          name: 'Example GmbH',
          country_iso: 'AT',
          address_street: 'Hauptstraße 1',
          address_line2: null,
          address_zip: '1010',
          address_city: 'Wien',
          tax_number: '123/4567',
          vat_id: 'ATU12345678',
          iban: null,
          bic: null,
          bank_name: null,
          email: null,
          phone: null,
          registration_number: null,
          registration_court: null,
          representatives: null,
        },
      },
    });

    expect(response.margin_scheme_legal_note).toBe(
      MARGIN_SCHEME_LEGAL_NOTES.AT,
    );
    expect(response.margin_scheme_legal_note).toContain('§ 24 UStG 1994');
    expect(response.margin_scheme_legal_note).not.toContain('§ 25a');
  });

  it('omits margin_scheme_legal_note without snapshot seller even if legal_entity is DE', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-legacy-margin',
      tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
      snapshot: { schema_version: 1, tax_mode: 'MARGIN_SCHEME' },
      legal_entity: { country_iso: 'DE' },
    });

    expect(response).not.toHaveProperty('margin_scheme_legal_note');
  });

  it.each([
    {
      name: 'unpaid issued invoice',
      status: InvoiceStatus.ISSUED,
      total_gross: '120.00',
      credit_notes: [],
      payments: [],
      expectedPaid: '0.00',
      expectedOutstanding: '120.00',
    },
    {
      name: 'partially paid 50 of 120',
      status: InvoiceStatus.ISSUED,
      total_gross: '120.00',
      credit_notes: [],
      payments: [{ status: PaymentStatus.SETTLED, amount: '50.00' }],
      expectedPaid: '50.00',
      expectedOutstanding: '70.00',
    },
    {
      name: 'fully paid invoice',
      status: InvoiceStatus.PAID,
      total_gross: '120.00',
      credit_notes: [],
      payments: [{ status: PaymentStatus.SETTLED, amount: '120.00' }],
      expectedPaid: '120.00',
      expectedOutstanding: '0.00',
    },
    {
      name: 'credit note reduces gross before payment',
      status: InvoiceStatus.ISSUED,
      total_gross: '120.00',
      credit_notes: [
        { status: CreditNoteStatus.FINALIZED, total_gross: '30.00' },
        { status: CreditNoteStatus.DRAFT, total_gross: '50.00' },
      ],
      payments: [{ status: PaymentStatus.SETTLED_EXTERNAL, amount: '50.00' }],
      expectedPaid: '50.00',
      expectedOutstanding: '40.00',
    },
  ])(
    'computes paid_amount and outstanding_amount for $name and strips raw relations',
    ({
      status,
      total_gross,
      credit_notes,
      payments,
      expectedPaid,
      expectedOutstanding,
    }) => {
      const response = omitInvoiceSnapshot({
        id: 'invoice-balance',
        status,
        total_gross,
        snapshot: null,
        credit_notes,
        payments,
      });

      expect(response.paid_amount).toBe(expectedPaid);
      expect(response.outstanding_amount).toBe(expectedOutstanding);
      expect(response).not.toHaveProperty('credit_notes');
      expect(response).not.toHaveProperty('payments');
    },
  );

  it('AUT-4237: reports what is written off, without taken-back entries', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-written-off',
      status: InvoiceStatus.ISSUED,
      total_gross: '120.00',
      snapshot: null,
      credit_notes: [],
      payments: [],
      write_offs: [
        { amount: '48.00', reversed_on: null },
        { amount: '10.00', reversed_on: new Date('2026-12-10') },
      ],
    });

    expect(response.written_off_amount).toBe('48.00');
    expect(response.outstanding_amount).toBe('72.00');
  });

  it('reports credited_amount from finalized credit notes only', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-credited',
      status: InvoiceStatus.ISSUED,
      total_gross: '120.00',
      snapshot: null,
      credit_notes: [
        { status: CreditNoteStatus.FINALIZED, total_gross: '120.00' },
        { status: CreditNoteStatus.DRAFT, total_gross: '50.00' },
      ],
      payments: [],
    });

    expect(response.credited_amount).toBe('120.00');
  });

  it.each([
    {
      name: 'paid and fully credited',
      paid: '161.40',
      credit: '161.40',
      gross: '161.40',
      status: InvoiceStatus.PAID,
      expected: '161.40',
      outstanding: '0.00',
    },
    {
      name: 'unpaid and fully credited',
      paid: '0.00',
      credit: '100.00',
      gross: '100.00',
      status: InvoiceStatus.ISSUED,
      expected: '0.00',
      outstanding: '0.00',
    },
  ])(
    'customer_credit_amount for $name invoice (AUT-1349)',
    ({ paid, credit, gross, status, expected, outstanding }) => {
      const response = omitInvoiceSnapshot({
        id: 'invoice-credit',
        status,
        total_gross: gross,
        snapshot: null,
        credit_notes: [
          { status: CreditNoteStatus.FINALIZED, total_gross: credit },
        ],
        payments:
          Number(paid) > 0
            ? [{ status: PaymentStatus.SETTLED, amount: paid }]
            : [],
      });

      expect(response.outstanding_amount).toBe(outstanding);
      expect(response.customer_credit_amount).toBe(expected);
    },
  );

  it('AUT-2660 derives payment_state OVERPAID and the credit 82.00 without changing the status', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-overpaid',
      status: InvoiceStatus.ISSUED,
      total_gross: '288.00',
      snapshot: null,
      credit_notes: [
        { status: CreditNoteStatus.FINALIZED, total_gross: '120.00' },
      ],
      payments: [{ status: PaymentStatus.SETTLED, amount: '250.00' }],
    });

    expect(response.status).toBe(InvoiceStatus.ISSUED);
    expect(response.payment_state).toBe('OVERPAID');
    expect(response.customer_credit_amount).toBe('82.00');
  });

  it.each([InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED])(
    'omits payment_state for %s invoices',
    (status) => {
      const response = omitInvoiceSnapshot({
        id: 'invoice-no-state',
        status,
        total_gross: '120.00',
        snapshot: null,
        credit_notes: [],
        payments: [],
      });

      expect(response).not.toHaveProperty('payment_state');
    },
  );

  it.each([InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED])(
    'omits paid_amount and outstanding_amount for %s invoices so no false outstanding is shown',
    (status) => {
      const response = omitInvoiceSnapshot({
        id: 'invoice-non-receivable',
        status,
        total_gross: '120.00',
        snapshot: null,
        credit_notes: [],
        payments: [],
      });

      expect(response).not.toHaveProperty('paid_amount');
      expect(response).not.toHaveProperty('outstanding_amount');
      expect(response).not.toHaveProperty('customer_credit_amount');
      expect(response).not.toHaveProperty('credit_notes');
      expect(response).not.toHaveProperty('payments');
    },
  );

  it('AUT-4550: returns money paid for the customer apart from the VAT table', () => {
    const vat = {
      rate: '19.00',
      net: '10000.00',
      tax: '1900.00',
      gross: '11900.00',
    };
    const response = omitInvoiceSnapshot({
      id: 'invoice-pass-through',
      status: 'ISSUED',
      tax_mode: InvoiceTaxMode.STANDARD,
      snapshot: {
        ...marginV2SnapshotBase,
        seller: { name: 'Garage GmbH' },
        tax_mode: 'STANDARD',
        items: [
          { ...marginV2SnapshotBase.items[0], net: '10000.00' },
          {
            ...marginV2SnapshotBase.items[0],
            id: 'fee',
            net: '180.00',
            non_revenue: 'PASS_THROUGH',
          },
        ],
        tax_breakdown: [
          { rate: '0.00', net: '180.00', tax: '0.00', gross: '180.00' },
          vat,
        ],
        total_net: '10180.00',
        total_tax: '1900.00',
        total_gross: '12080.00',
      },
    });

    expect(response.tax_breakdown).toEqual([vat]);
    expect(response).toMatchObject({ pass_through_total: '180.00' });
  });

  // AUT-1094 S1 & S2: issued invoice exposes frozen per-rate tax_breakdown and payment_terms from v2 snapshot
  it('AUT-1094: exposes tax_breakdown and payment_terms from v2 snapshot on issued invoices', () => {
    const taxBreakdown = [
      { rate: '10.00', net: '30.12', tax: '3.01', gross: '33.13' },
      { rate: '20.00', net: '30.06', tax: '6.01', gross: '36.07' },
    ];
    const response = omitInvoiceSnapshot({
      id: 'invoice-issued-multirate',
      status: 'ISSUED',
      tax_mode: InvoiceTaxMode.STANDARD,
      snapshot: {
        ...marginV2SnapshotBase,
        seller: { name: 'Garage GmbH' },
        tax_mode: 'STANDARD',
        payment_terms: { days: 14, text: 'Zahlbar innerhalb von 14 Tagen.' },
        tax_breakdown: taxBreakdown,
        total_net: '60.18',
        total_tax: '9.02',
        total_gross: '69.20',
      },
    });

    expect(response.tax_breakdown).toEqual(taxBreakdown);
    expect(response.payment_terms).toEqual({
      days: 14,
      text: 'Zahlbar innerhalb von 14 Tagen.',
    });
  });

  // AUT-1094 S3: pre-AUT-1087 frozen snapshot is returned verbatim, never recomputed from items
  it('AUT-1094: preserves frozen pre-1087 snapshot tax_breakdown without recomputing from items', () => {
    const frozenBreakdown = [
      { rate: '10.00', net: '30.12', tax: '3.00', gross: '33.12' },
      { rate: '20.00', net: '30.06', tax: '6.00', gross: '36.06' },
    ];
    const response = omitInvoiceSnapshot({
      id: 'invoice-pre-1087',
      status: 'ISSUED',
      tax_mode: InvoiceTaxMode.STANDARD,
      items: [
        { id: 'l1', quantity: '1', unit_price: '10.02', tax_rate: 20 },
        { id: 'l2', quantity: '1', unit_price: '10.02', tax_rate: 20 },
        { id: 'l3', quantity: '1', unit_price: '10.02', tax_rate: 20 },
        { id: 'l4', quantity: '1', unit_price: '10.04', tax_rate: 10 },
        { id: 'l5', quantity: '1', unit_price: '10.04', tax_rate: 10 },
        { id: 'l6', quantity: '1', unit_price: '10.04', tax_rate: 10 },
      ],
      snapshot: {
        ...marginV2SnapshotBase,
        seller: { name: 'Garage GmbH' },
        tax_mode: 'STANDARD',
        tax_breakdown: frozenBreakdown,
        total_net: '60.18',
        total_tax: '9.00',
        total_gross: '69.18',
      },
    });

    expect(response.tax_breakdown).toEqual(frozenBreakdown);
  });

  // AUT-1094 S4 & Anti-criteria: draft computes per-rate tax_breakdown using AUT-1087 Decimal half-up rule
  it('AUT-1094: computes per-rate tax_breakdown and payment_terms for DRAFT invoices', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-draft-multirate',
      status: 'DRAFT',
      tax_mode: InvoiceTaxMode.STANDARD,
      snapshot: null,
      customer: { payment_terms_days: 30 },
      legal_entity: {
        country_iso: 'AT',
        payment_terms_days: 14,
        payment_terms_text: 'Zahlbar innerhalb von 30 Tagen.',
      },
      items: [
        { id: 'l1', quantity: '1', unit_price: '10.02', tax_rate: 20 },
        { id: 'l2', quantity: '1', unit_price: '10.02', tax_rate: 20 },
        { id: 'l3', quantity: '1', unit_price: '10.02', tax_rate: 20 },
        { id: 'l4', quantity: '1', unit_price: '10.04', tax_rate: 10 },
        { id: 'l5', quantity: '1', unit_price: '10.04', tax_rate: 10 },
        { id: 'l6', quantity: '1', unit_price: '10.04', tax_rate: 10 },
      ],
    });

    expect(response.tax_breakdown).toEqual([
      { rate: '10.00', net: '30.12', tax: '3.01', gross: '33.13' },
      { rate: '20.00', net: '30.06', tax: '6.01', gross: '36.07' },
    ]);
    expect(response.payment_terms).toEqual({
      days: 30,
      text: 'Zahlbar innerhalb von 30 Tagen.',
    });
    expect(response).not.toHaveProperty('legal_entity');
  });

  // AUT-1094 review: issuing rejects missing days (resolveInvoicePaymentTermsDays), so a draft must not invent 0
  it('AUT-1170: uses the customer payment text on DRAFT invoices and falls back to the legal entity text', () => {
    const base = {
      status: InvoiceStatus.DRAFT,
      snapshot: null,
      legal_entity: {
        payment_terms_days: 30,
        payment_terms_text: 'Zahlbar innerhalb von 30 Tagen.',
      },
    };
    const withCustomerText = omitInvoiceSnapshot({
      ...base,
      customer: { payment_terms_days: 14, payment_terms_text: 'Netto 14 Tage' },
    } as never) as { payment_terms?: unknown };
    const withoutCustomerText = omitInvoiceSnapshot({
      ...base,
      customer: { payment_terms_days: null, payment_terms_text: null },
    } as never) as { payment_terms?: unknown };

    expect(withCustomerText.payment_terms).toEqual({
      days: 14,
      text: 'Netto 14 Tage',
    });
    expect(withoutCustomerText.payment_terms).toEqual({
      days: 30,
      text: 'Zahlbar innerhalb von 30 Tagen.',
    });
  });

  it('AUT-3404: a DRAFT without any own text shows the standard text', () => {
    const response = omitInvoiceSnapshot({
      status: InvoiceStatus.DRAFT,
      snapshot: null,
      customer: { payment_terms_days: null, payment_terms_text: null },
      legal_entity: { payment_terms_days: 14, payment_terms_text: null },
    } as never) as { payment_terms?: unknown };

    expect(response.payment_terms).toEqual({
      days: 14,
      text: 'Zahlbar innerhalb von 14 Tagen ohne Abzug.',
    });
  });

  it('AUT-1170: issued invoices keep the snapshot terms when the customer terms change later', () => {
    const response = omitInvoiceSnapshot({
      status: InvoiceStatus.ISSUED,
      snapshot: {
        ...marginV2SnapshotBase,
        seller: { name: 'Garage GmbH' },
        tax_mode: 'STANDARD',
        payment_terms: { days: 14, text: 'Frozen text' },
      },
      customer: { payment_terms_days: 60, payment_terms_text: 'Changed later' },
      legal_entity: { payment_terms_days: 30, payment_terms_text: 'Entity' },
    } as never) as { payment_terms?: unknown };

    expect(response.payment_terms).toEqual({ days: 14, text: 'Frozen text' });
  });

  it('AUT-1094: omits draft payment_terms when neither customer nor legal entity defines days', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-draft-no-days',
      status: 'DRAFT',
      tax_mode: InvoiceTaxMode.STANDARD,
      snapshot: null,
      customer: { payment_terms_days: null },
      legal_entity: {
        country_iso: 'AT',
        payment_terms_days: null,
        payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
      },
      items: [{ id: 'l1', quantity: '1', unit_price: '10.00', tax_rate: 20 }],
    });

    expect(response).not.toHaveProperty('payment_terms');
  });

  it('AUT-1094: omits tax_breakdown for MARGIN_SCHEME invoices', () => {
    const response = omitInvoiceSnapshot({
      id: 'invoice-draft-margin',
      status: 'DRAFT',
      tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
      snapshot: null,
      items: [{ id: 'l1', quantity: '1', unit_price: '15000.00', tax_rate: 0 }],
    });

    expect(response.tax_breakdown).toBeUndefined();
  });

  describe('invoice discount row (AUT-3334)', () => {
    const items = [
      {
        id: 'l1',
        quantity: '1',
        unit_price: '80.00',
        tax_rate: '20',
        line_discount_type: 'FLAT_AMOUNT',
        line_discount_value: '5.00',
      },
      {
        id: 'l2',
        quantity: '4',
        unit_price: '120.55',
        tax_rate: '20',
        line_discount_type: 'PERCENTAGE',
        line_discount_value: '7.5',
      },
    ];
    type Response = {
      items: Array<{
        net_amount: string;
        net_before_invoice_discount?: string;
      }>;
      invoice_discount?: { subtotal: string; amount: string };
    };
    const respond = (extra: Record<string, unknown>) =>
      omitInvoiceSnapshot({
        snapshot: null,
        items,
        global_discount_type: 'FLAT_AMOUNT',
        global_discount_value: '33.33',
        ...extra,
      } as never) as unknown as Response;

    it('WHEN a draft has an invoice discount THEN lines carry their net before it and the discount is summed', () => {
      const response = respond({ status: InvoiceStatus.DRAFT });

      expect(
        response.items.map((item) => item.net_before_invoice_discount),
      ).toEqual(['75.00', '446.03']);
      expect(response.invoice_discount).toMatchObject({
        subtotal: '521.03',
        amount: '33.33',
      });
    });

    it('WHEN an issued invoice froze no net before the discount THEN the response stays as before', () => {
      const response = respond({ status: InvoiceStatus.ISSUED });

      expect(response).not.toHaveProperty('invoice_discount');
      expect(response.items[0]).not.toHaveProperty(
        'net_before_invoice_discount',
      );
    });

    it('WHEN an issued snapshot froze the nets before the discount THEN they are returned', () => {
      const response = respond({
        status: InvoiceStatus.ISSUED,
        snapshot: {
          ...marginV2SnapshotBase,
          seller: { name: 'Garage GmbH' },
          tax_mode: 'STANDARD',
          items: [
            { id: 'l1', net_before_invoice_discount: '75.00' },
            { id: 'l2', net_before_invoice_discount: '446.03' },
          ],
        },
      });

      expect(response.invoice_discount).toMatchObject({
        subtotal: '521.03',
        amount: '33.33',
      });
    });
  });

  describe('discount of the credited invoice (AUT-4829)', () => {
    const takeover = {
      invoice_number: 'R-1',
      type: 'FLAT_AMOUNT',
      value: '50.00',
    };

    it.each([
      [
        'taken over',
        InvoiceStatus.DRAFT,
        'FLAT_AMOUNT',
        50,
        { ...takeover, taken_over: true },
      ],
      [
        'not taken over',
        InvoiceStatus.DRAFT,
        null,
        null,
        { ...takeover, taken_over: false },
      ],
      ['another amount', InvoiceStatus.DRAFT, 'FLAT_AMOUNT', 40, undefined],
      ['another type', InvoiceStatus.DRAFT, 'PERCENTAGE', 50, undefined],
      ['issued', InvoiceStatus.ISSUED, 'FLAT_AMOUNT', 50, undefined],
    ])(
      'WHEN %s THEN the hint fits and the link stays private',
      (_name, status, type, value, expected) => {
        const response = omitInvoiceSnapshot({
          snapshot: null,
          status,
          global_discount_type: type,
          global_discount_value: value,
          discount_source_invoice_id: 'invoice-0',
          discount_source_invoice: {
            invoice_number: 'R-1',
            global_discount_type: 'FLAT_AMOUNT',
            global_discount_value: '50.00',
          },
        } as never) as Record<string, unknown>;

        expect(response.discount_takeover).toEqual(expected);
        expect(response).not.toHaveProperty('discount_source_invoice_id');
        expect(response).not.toHaveProperty('discount_source_invoice');
      },
    );
  });

  describe('item net_amount (AUT-2632)', () => {
    const draft = (
      items: Array<Record<string, unknown>>,
      extra: Record<string, unknown> = {},
    ) => ({
      snapshot: null,
      status: InvoiceStatus.DRAFT,
      total_net: '185.86',
      total_gross: '223.03',
      items: items.map((item, index) => ({
        id: `l${index + 1}`,
        tax_rate: '20',
        ...item,
      })),
      ...extra,
    });

    it('rounds each line half-up so the lines add up to the stored net total', () => {
      const response = omitInvoiceSnapshot(
        draft([
          { quantity: '1.5', unit_price: '96.33' },
          { quantity: '0.35', unit_price: '118.17' },
        ]) as never,
      ) as { items: Array<{ net_amount: string }>; total_net: string };

      expect(response.items.map((item) => item.net_amount)).toEqual([
        '144.50',
        '41.36',
      ]);
      expect(response.total_net).toBe('185.86');
    });

    it('applies line discounts (percent and fixed) and the global discount', () => {
      const response = omitInvoiceSnapshot(
        draft(
          [
            {
              quantity: '2',
              unit_price: '50.00',
              line_discount_type: 'PERCENTAGE',
              line_discount_value: '10',
            },
            {
              quantity: '1',
              unit_price: '40.00',
              line_discount_type: 'FLAT_AMOUNT',
              line_discount_value: '5.00',
            },
          ],
          {
            global_discount_type: 'FLAT_AMOUNT',
            global_discount_value: '10.00',
          },
        ) as never,
      ) as { items: Array<{ net_amount: string }> };

      expect(response.items.map((item) => item.net_amount)).toEqual([
        '82.80',
        '32.20',
      ]);
    });

    it('leaves amounts without a rounding remainder exactly as they are', () => {
      const response = omitInvoiceSnapshot(
        draft([
          { quantity: '2', unit_price: '10.00' },
          { quantity: '1', unit_price: '5.50' },
        ]) as never,
      ) as { items: Array<{ net_amount: string }> };

      expect(response.items.map((item) => item.net_amount)).toEqual([
        '20.00',
        '5.50',
      ]);
    });
  });
});
