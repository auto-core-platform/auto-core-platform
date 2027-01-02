import { vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { customerRow } from '../invoice-fixtures.spec.support.js';
import { prepareCollectiveInvoice } from './collective-invoice-snapshot.js';
import type {
  CollectiveInvoiceDelivery,
  CollectiveInvoiceInput,
  CollectiveInvoiceLine,
} from './collective-invoice.types.js';

const d = (value: string) => new Prisma.Decimal(value);

const collectiveSeller = {
  id: 'le-1',
  tenant_id: 'tenant-a',
  name: 'E2E GmbH',
  country_iso: 'AT',
  is_active: true,
  address_street: 'Hauptstraße 1',
  address_line2: null,
  address_zip: '1010',
  address_city: 'Wien',
  tax_number: null,
  vat_id: 'ATU12345678',
  iban: 'AT611904300234573201',
  bic: null,
  bank_name: null,
  email: 'office@example.test',
  phone: '+43 1 1234567',
  registration_number: null,
  registration_court: null,
  representatives: null,
  payment_terms_days: 14,
  payment_terms_text: null,
  seller_contact_name: 'Erika Muster',
  electronic_address: 'office@example.test',
  electronic_address_scheme: 'EM',
  payment_means_code: '58',
  eInvoiceSetting: null,
  eInvoiceApprovals: [],
  eInvoiceRecipients: [],
};

/** For `collectiveTx`: a German seller whose customer must get an XRechnung. */
export const structuredSeller = (recipient: Record<string, unknown> = {}) => ({
  country_iso: 'DE',
  vat_id: 'DE123456789',
  iban: 'DE02120300000000202051',
  eInvoiceSetting: {
    entitled: true,
    enabled: true,
    profile_codes: ['XRECHNUNG_CII_3_0'],
  },
  eInvoiceRecipients: [
    {
      customer_id: 'customer-1',
      customer_type: 'B2B',
      established_in_germany: true,
      required_profile: 'XRECHNUNG_CII_3_0',
      preferred_profile: null,
      pdf_consent_at: null,
      electronic_address: 'eingang@example.test',
      electronic_address_scheme: 'EM',
      buyer_reference: 'LEITWEG-1',
      ...recipient,
    },
  ],
});

const mappingRule = (taxRate: string) => ({
  sourceCategoryKey: 'revenue_group:5',
  sourceCategoryLabel: 'Parts',
  taxMode: 'STANDARD',
  taxRate,
  revenueAccount: '8400',
  taxTreatment: 'automatic',
});

/** Only the reads of the collective invoice; any other access fails the test. */
export function collectiveTx(sellerOverrides: Record<string, unknown> = {}) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'asset-1' }]),
    tenant: {
      findFirst: vi.fn().mockResolvedValue({ default_locale: 'de' }),
    },
    legalEntity: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ ...collectiveSeller, ...sellerOverrides }),
    },
    legalEntityAccountingProfile: {
      findFirst: vi.fn().mockResolvedValue({
        profile_code: 'ACP-DATEV-DE-EUR-1',
        version: 1,
        default_debtor_account: '10000',
        mapping_rules: ['20.00', '19.00', '16.00', '7.00'].map(mappingRule),
      }),
    },
    legalEntityFinanceSettings: {
      findFirst: vi.fn().mockResolvedValue({ lock_date: null }),
    },
    documentBrandProfile: { findFirst: vi.fn().mockResolvedValue(null) },
    documentBrandAsset: { findFirst: vi.fn() },
  };
}

export const collectiveRecipient = customerRow({
  id: 'customer-1',
  tenant_id: 'tenant-a',
  type: 'COMPANY',
  company_name: 'Taxi Huber GmbH',
  first_name: '',
  last_name: '',
  address_street: 'Kundenstraße 2',
  address_zip: '1020',
  address_city: 'Wien',
  address_country: 'AT',
});

export const collectiveDelivery = (
  id: string,
  overrides: Partial<CollectiveInvoiceDelivery> = {},
): CollectiveInvoiceDelivery => ({
  id,
  number: `LS-2026-${id}`,
  date: '2026-12-03',
  salesOrderId: `order-${id}`,
  orderNumber: `SO-${id}`,
  orderingCustomer: null,
  ...overrides,
});

export const collectiveLine = (
  id: string,
  deliveryId: string,
  net: string,
  overrides: Partial<CollectiveInvoiceLine> = {},
): CollectiveInvoiceLine => ({
  itemId: id,
  deliveryId,
  deliveryLineId: `delivery-line-${id}`,
  catalogItemId: 'part-1',
  description: `Part ${id}`,
  partNumber: `P-${id}`,
  unit: 'PCS',
  quantity: d('1'),
  unitPrice: d(net),
  discountType: null,
  discountValue: null,
  net: d(net),
  taxRate: d('20'),
  revenueGroupId: 5,
  revenueGroupName: 'Parts',
  ...overrides,
});

/** A line that can be written as an e-invoice. */
export const germanLine = (
  id: string,
  net: string,
  overrides: Partial<CollectiveInvoiceLine> = {},
): CollectiveInvoiceLine =>
  collectiveLine(id, '1', net, {
    unit: 'pcs',
    taxRate: d('19'),
    ...overrides,
  });

export const collectiveInput = (
  overrides: Partial<CollectiveInvoiceInput> = {},
): CollectiveInvoiceInput => ({
  tenantId: 'tenant-a',
  siteId: 'site-1',
  legalEntityId: 'le-1',
  invoiceId: 'invoice-1',
  recipient: collectiveRecipient,
  billingMonth: '2026-12',
  timeZone: 'Europe/Vienna',
  issueDate: new Date('2026-12-31T10:00:00.000Z'),
  committedAt: new Date('2026-12-31T10:00:00.000Z'),
  sourceFingerprint: 'a'.repeat(64),
  deliveries: [collectiveDelivery('1')],
  lines: [collectiveLine('1', '1', '100.00')],
  ...overrides,
});

/** Runs with the branding writer on, as in production. */
export async function withBrandingWriter<T>(run: () => Promise<T>): Promise<T> {
  const before = process.env.INVOICE_BRANDING_WRITER_ENABLED;
  process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
  try {
    return await run();
  } finally {
    if (before === undefined) {
      delete process.env.INVOICE_BRANDING_WRITER_ENABLED;
    } else {
      process.env.INVOICE_BRANDING_WRITER_ENABLED = before;
    }
  }
}

export const prepareCollective = (
  overrides: Partial<CollectiveInvoiceInput> = {},
  tx = collectiveTx(),
  options?: Parameters<typeof prepareCollectiveInvoice>[2],
): ReturnType<typeof prepareCollectiveInvoice> =>
  withBrandingWriter(() =>
    prepareCollectiveInvoice(tx as never, collectiveInput(overrides), options),
  );

/** One line whose frozen net differs from quantity x price less discount: two for 0.09, one came back. */
export const returnedPennyLine = () =>
  collectiveLine('1', '1', '0.05', {
    unitPrice: d('0.05'),
    discountType: 'PERCENTAGE',
    discountValue: d('10'),
  });
