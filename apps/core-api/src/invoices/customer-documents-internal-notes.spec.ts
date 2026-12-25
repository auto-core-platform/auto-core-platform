import {
  CustomerType,
  InvoiceStatus,
  InvoiceTaxMode,
  LegalEntityCountry,
  Prisma,
  RksvMode,
} from '@prisma/client';
import { extractVisibleTextFromHtml } from '../common/pdf/pdf-html-text.js';
import { escapeHtml } from '../common/pdf/pdf-layout.js';
import { pdfLocaleString, loadPdfLocaleJson } from '../common/i18n/pdf-locale-test-helpers.js';
import { buildCreditNoteSnapshot } from '../credit-notes/credit-note-snapshot.js';
import { ORDER_FOR_ESTIMATE_SELECT } from '../workshop/workshop-estimate-order.select.js';
import {
  buildWorkshopHtmlDocument,
  buildWorkshopInternalNotesSection,
} from '../workshop/workshop-pdf.layout.js';
import { buildWorkshopPdfFixtureOrder } from '../workshop/workshop-pdf.fixture.js';
import { getWorkshopPdfCopy } from '../workshop/workshop-pdf-copy.js';
import { customerRow } from './invoice-fixtures.spec.support.js';
import { persistDraftInvoice } from './invoice-creation.helpers.js';
import { createInvoicePdfDateFormatter } from './invoice-pdf-date-format.helpers.js';
import { resolveInvoicePdfLayoutContext } from './invoice-pdf-layout-context.js';
import { buildInvoiceHtmlDocumentForSnapshot } from './invoice-pdf-localized.layout.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';
import { buildInvoiceSnapshot } from './invoice-snapshot.js';
import { buildInvoiceSnapshotV2 } from './invoice-snapshot-v2.js';

/** AUT-2541: an internal note never reaches a document the customer receives. */
const MARKER = 'INTERNAL-ONLY-kulanz-4711';
const zero = new Prisma.Decimal(0);

const seller = {
  id: 'le-1',
  tenant_id: 'tenant-1',
  name: 'E2E GmbH',
  country_iso: LegalEntityCountry.AT,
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
  rksv_mode: RksvMode.OFF,
  createdAt: new Date(),
  updatedAt: new Date(),
};

/** Runs the real draft creation for an order carrying the marker and returns the invoice row it writes. */
async function invoiceRowCreatedFromOrder(
  split: boolean,
  internalNotes: string | null = null,
) {
  const tx = {
    site: {
      findFirst: jest.fn().mockResolvedValue({ id: 'site-1', legal_entity_id: 'le-1' }),
    },
    invoice: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(data),
      ),
    },
  };
  await persistDraftInvoice(tx as never, {
    order: { id: 'wo-1', customer_id: 'cust-1', notes: MARKER } as never,
    itemsData: [],
    totals: {
      subtotal: zero,
      taxTotal: zero,
      total: zero,
      totalNet: zero,
      totalTax: zero,
      totalGross: zero,
    },
    tenantId: 'tenant-1',
    orderSiteId: 'site-1',
    ...(split
      ? {
          split: {
            costBearer: 'WARRANTY' as never,
            payerCustomerId: 'payer-1',
            warrantyClaimId: null,
          },
        }
      : {}),
  });
  const data = tx.invoice.create.mock.calls[0][0].data;
  return {
    id: 'inv-1',
    tenant_id: 'tenant-1',
    invoice_number: 'RE-2026-0001',
    draft_number: 'RE-D-1',
    draft_number_seq: 1,
    customer_id: 'cust-1',
    vehicle_id: null,
    sales_order_id: null,
    workshop_order_id: 'wo-1',
    vehicle_sale_id: null,
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    tax_mode: InvoiceTaxMode.STANDARD,
    cost_bearer: 'CUSTOMER' as const,
    warranty_claim_id: null,
    status: InvoiceStatus.FINALIZED,
    date: new Date('2026-09-20T10:00:00.000Z'),
    date_day: new Date('2026-09-20T00:00:00.000Z'),
    due_date: new Date('2026-10-04T10:00:00.000Z'),
    due_date_manual: false,
    billing_round: 0,
    fully_credited_at: null,
    supply_date_from: null,
    supply_date_to: null,
    currency: 'EUR',
    global_discount_type: null,
    global_discount_value: null,
    total_net: new Prisma.Decimal('100.00'),
    total_tax: new Prisma.Decimal('20.00'),
    total_gross: new Prisma.Decimal('120.00'),
    notes: (data.notes as string | undefined) ?? null,
    internal_notes: internalNotes,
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
  };
}

function renderPdfText(stored: ReturnType<typeof snapshotV2>): string {
  const snapshot = toRenderableInvoiceSnapshot(stored, 'RE-2026-0001', 'inv-1');
  if (!snapshot) throw new Error('snapshot is not renderable');
  const ctx = resolveInvoicePdfLayoutContext(snapshot);
  return extractVisibleTextFromHtml(
    buildInvoiceHtmlDocumentForSnapshot(
      snapshot,
      'RE-2026-0001',
      escapeHtml,
      createInvoicePdfDateFormatter(snapshot),
      ctx,
    ),
  );
}

function snapshotV2(invoice: Awaited<ReturnType<typeof invoiceRowCreatedFromOrder>>) {
  return buildInvoiceSnapshotV2({
    invoice: invoice,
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
        accountingAllocation: {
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
        },
      },
    ],
    documentLocale: 'de',
  });
}

describe('AUT-2541 customer documents never carry internal notes', () => {
  const notesTitle = pdfLocaleString(loadPdfLocaleJson('de'), 'invoice.notesTitle');

  it.each([
    ['regular order invoice', false, null],
    ['split invoice to a third party', true, null],
    ['free invoice with an internal note', false, MARKER],
  ])(
    '%s: marker is in no snapshot (V1/V2), PDF text or API-facing invoice row',
    async (_label, split, internalNotes) => {
      const invoice = await invoiceRowCreatedFromOrder(split, internalNotes);
      const v1 = buildInvoiceSnapshot(invoice);
      const v2 = snapshotV2(invoice);
      const pdfText = renderPdfText(v2);

      expect(invoice.notes).toBeNull();
      expect(JSON.stringify(v1)).not.toContain(MARKER);
      expect(JSON.stringify(v2)).not.toContain(MARKER);
      expect(pdfText).not.toContain(MARKER);
      expect(pdfText).not.toContain(notesTitle);
    },
  );

  it('prints a filled customer remark under the notes title, as plain text', async () => {
    const invoice = {
      ...(await invoiceRowCreatedFromOrder(false)),
      notes: 'Bitte <b>beachten</b>',
    };
    const text = renderPdfText(snapshotV2(invoice));
    expect(text).toContain(notesTitle);
    expect(text).toContain('Bitte &lt;b&gt;beachten&lt;/b&gt;');
  });

  it('credit note drops the notes of the original snapshot', async () => {
    const original = {
      ...snapshotV2(await invoiceRowCreatedFromOrder(false)),
      notes: MARKER,
    };
    const credit = buildCreditNoteSnapshot({
      originalSnapshot: original,
      originalInvoiceId: 'inv-1',
      originalInvoiceNumber: 'RE-2026-0001',
      originalInvoiceDate: new Date('2026-09-20T10:00:00.000Z'),
      reason: 'Retoure',
      creditDate: new Date('2026-09-21T10:00:00.000Z'),
      isFullCredit: true,
      lineSnapshots: [],
      committedAt: new Date('2026-09-21T10:00:00.000Z'),
    });
    expect(credit.notes).toBeNull();
    expect(JSON.stringify(credit)).not.toContain(MARKER);
  });

  it('estimate (KVA) never reads the order notes', () => {
    expect(Object.keys(ORDER_FOR_ESTIMATE_SELECT)).not.toContain('notes');
  });

  it('job card prints the order note only in its labelled internal section', () => {
    const order = buildWorkshopPdfFixtureOrder({ notes: MARKER });
    const html = buildWorkshopHtmlDocument(
      order,
      order.order_number,
      escapeHtml,
      'de',
      'localized',
    );
    const internal = buildWorkshopInternalNotesSection(
      MARKER,
      escapeHtml,
      getWorkshopPdfCopy('de', 'localized'),
    );
    expect(html).toContain(MARKER);
    expect(html.replace(internal, '')).not.toContain(MARKER);
  });
});
