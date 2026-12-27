import {
  I18N_TRANSLATION_BUNDLE_VERSION,
} from '../common/i18n/display-language.js';
import { resolveInvoicePdfLayoutContext } from './invoice-pdf-layout-context.js';
import { buildInvoiceDocument } from './invoice-pdf.document.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';

describe('toRenderableInvoiceSnapshot', () => {
  const v2Snapshot = {
    schema_version: 2,
    document_kind: 'INVOICE',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    currency: 'EUR',
    seller: {
      name: 'E2E GmbH',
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
    customer: {
      type: 'PRIVATE',
      company_name: null,
      first_name: 'Max',
      last_name: 'Mustermann',
      email: null,
      phone: null,
      vat_id: null,
      address_street: 'Kundenstraße 2',
      address_city: 'Wien',
      address_zip: '1020',
      address_country: 'AT',
    },
    vehicle: null,
    date: '2026-09-20',
    due_date: '2026-10-04',
    supply_date_from: '2026-09-20',
    supply_date_to: '2026-09-20',
    payment_terms: {
      days: 14,
      text: 'Zahlbar innerhalb von 14 Tagen.',
    },
    items: [
      {
        id: 'line-1',
        description: 'Service',
        quantity: '1.000',
        unit_price: '100.00',
        tax_rate: '20.00',
        line_discount_type: null,
        line_discount_value: null,
        net: '100.00',
        tax: '20.00',
        gross: '120.00',
        revenue_group_name: 'Sales',
        accounting_allocation: {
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
          countryIso: 'DE',
          currency: 'EUR',
        },
      },
    ],
    tax_breakdown: [{ rate: '20.00', net: '100.00', tax: '20.00', gross: '120.00' }],
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
    notes: null,
    tax_mode: 'STANDARD',
    snapshot_created_at: '2026-09-20T12:00:00.000Z',
  };

  it('maps v2 snapshot presentation fields for PDF rendering', () => {
    const renderable = toRenderableInvoiceSnapshot(
      v2Snapshot,
      'RE-2026-0001',
      'inv-1',
    );

    expect(renderable).not.toBeNull();
    expect(renderable?.schema_version).toBe(2);
    expect(renderable?.seller?.name).toBe('E2E GmbH');
    expect(renderable?.supply_date_from).toBe('2026-09-20');
    expect(renderable?.payment_terms?.text).toBe(
      'Zahlbar innerhalb von 14 Tagen.',
    );
    expect(renderable?.items[0].line_total).toBe('100.00');
    expect(renderable?.tax_breakdown?.[0].gross).toBe('120.00');
  });

  it('prints the reason of a 0 % line with its description (AUT-4368)', () => {
    const renderable = toRenderableInvoiceSnapshot(
      {
        ...v2Snapshot,
        items: [
          {
            ...v2Snapshot.items[0],
            tax_rate: '0.00',
            tax_reason: 'Durchlaufender Posten',
          },
        ],
      },
      'RE-2026-0001',
      'inv-1',
    );

    expect(renderable?.items[0].description).toBe(
      'Service (0 %: Durchlaufender Posten)',
    );
  });

  it('preserves the branded template version and frozen branding data', () => {
    const branding = {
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
      resolved_at: '2026-09-20T12:00:00.000Z',
    } as const;
    const renderable = toRenderableInvoiceSnapshot(
      {
        ...v2Snapshot,
        template_version: 'invoice-brand-v1',
        branding,
      },
      'RE-2026-0001',
      'inv-1',
    );

    expect(renderable?.template_version).toBe('invoice-brand-v1');
    expect(renderable?.branding).toEqual(branding);
  });

  it('returns null for non-v2 snapshots', () => {
    expect(
      toRenderableInvoiceSnapshot({ schema_version: 1 }, 'RE-1', 'inv-1'),
    ).toBeNull();
  });

  it('omits tax_breakdown for margin-scheme snapshots', () => {
    const renderable = toRenderableInvoiceSnapshot(
      {
        ...v2Snapshot,
        tax_mode: 'MARGIN_SCHEME',
        tax_breakdown: [{ rate: '20.00', net: '15000.00', tax: '3000.00', gross: '18000.00' }],
        total_gross: '15000.00',
        total_tax: '0.00',
        items: [
          {
            ...v2Snapshot.items[0],
            net: '15000.00',
            tax: '0.00',
            gross: '15000.00',
          },
        ],
        margin: {
          cost_basis: '12000.00',
          margin_tax: '500.00',
          tax_rate: '20.00',
          calculation_profile: 'vehicle-margin-v1',
        },
      },
      'RE-2026-0002',
      'inv-2',
    );

    expect(renderable?.tax_breakdown).toBeUndefined();
    expect(renderable?.items[0].line_total).toBe('15000.00');
  });

  it('passes the frozen locale fields through to the renderable snapshot', () => {
    const renderable = toRenderableInvoiceSnapshot(
      {
        ...v2Snapshot,
        document_locale: 'en',
        format_locale: 'de-AT',
        translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
        legal_text_version: null,
      },
      'RE-2026-0003',
      'inv-3',
    );

    expect(renderable?.document_locale).toBe('en');
    expect(renderable?.format_locale).toBe('de-AT');
    expect(renderable?.translation_bundle_version).toBe(
      I18N_TRANSLATION_BUNDLE_VERSION,
    );
    expect(renderable).toHaveProperty('legal_text_version', null);
    expect(resolveInvoicePdfLayoutContext(renderable!)).not.toBeNull();
  });

  it('leaves locale fields absent for snapshots frozen before localisation', () => {
    const renderable = toRenderableInvoiceSnapshot(
      v2Snapshot,
      'RE-2026-0004',
      'inv-4',
    );

    expect(renderable?.document_locale).toBeUndefined();
    expect(renderable).not.toHaveProperty('translation_bundle_version');
    expect(resolveInvoicePdfLayoutContext(renderable!)).toBeNull();
  });

  it.each([
    [true, '8.7805', null],
    [undefined, '10.00', '12.20'],
  ])(
    'prints the parts discount unless it is hidden (AUT-4354, case 27): hidden %s',
    (hidden, unitPrice, discount) => {
      const [line] = v2Snapshot.items;
      const rendered = toRenderableInvoiceSnapshot(
        {
          ...v2Snapshot,
          ...(hidden ? { hide_parts_discount: hidden } : {}),
          items: [
            {
              ...line,
              quantity: '100.000',
              unit_price: '10.00',
              line_discount_type: 'PERCENTAGE',
              line_discount_value: '12.20',
              net: '878.05',
            },
          ],
        },
        'RE-1',
        'invoice-1',
      );

      expect(rendered!.items[0]).toMatchObject({
        unit_price: unitPrice,
        line_discount_value: discount,
        line_total: '878.05',
      });
    },
  );

  it.each([
    [
      'a calculated amount',
      {
        source: 'CALCULATOR',
        rate: 13,
        co2: 160,
        malus: '1800.00',
        deduction: '350.00',
      },
      /13[^"]*160[^"]*1\.800,00[^"]*350,00/,
    ],
    [
      'a typed amount',
      { source: 'MANUAL', source_text: 'Finanzamt Linz' },
      /Finanzamt Linz/,
    ],
  ])(
    'AUT-4555: prints how the NoVA was made for %s from the stored snapshot',
    (_case, nova_details, expected) => {
      const stored = {
        ...v2Snapshot,
        items: [{ ...v2Snapshot.items[0], nova_details }],
      };
      const rendered = toRenderableInvoiceSnapshot(
        stored,
        'inv-1',
        'RE-2026-0001',
      );
      const { blocks } = buildInvoiceDocument(rendered!, {
        tenantId: 'tenant-1',
      }).snapshot;
      expect(JSON.stringify(blocks).replace(/\u00a0/g, ' ')).toMatch(expected);
    },
  );

  it('prints the lines before the invoice discount and the discount as its own amount (AUT-3341)', () => {
    const discounted = {
      ...v2Snapshot,
      items: [{ ...v2Snapshot.items[0], net: '90.00' }],
      total_net: '90.00',
    };
    const renderable = toRenderableInvoiceSnapshot(discounted, 'RE-1', 'inv-1');

    expect(renderable?.global_discount_amount).toBe('10.00');
    expect(renderable?.items[0].line_total).toBe('100.00');
    expect(renderable?.total_net).toBe('90.00');
  });

  it('adds no invoice discount to an invoice with only a line discount (AUT-3341)', () => {
    const lineOnly = {
      ...v2Snapshot,
      items: [
        {
          ...v2Snapshot.items[0],
          line_discount_type: 'PERCENTAGE',
          line_discount_value: '10.00',
          net: '90.00',
        },
      ],
    };
    const renderable = toRenderableInvoiceSnapshot(lineOnly, 'RE-1', 'inv-1');

    expect(renderable).not.toHaveProperty('global_discount_amount');
    expect(renderable?.items[0].line_total).toBe('90.00');
  });
});
