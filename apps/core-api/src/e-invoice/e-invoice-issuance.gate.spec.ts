import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  assertEInvoiceIssuanceAllowed,
  E_INVOICE_PROFILE_INACTIVE_CODE,
  E_INVOICE_PROFILE_UNSUPPORTED_CODE,
  E_INVOICE_REVIEW_REQUIRED_CODE,
} from './e-invoice-issuance.gate.js';

const date = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const approval = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  classification: 'EXEMPT_TRANSITIONAL',
  valid_from: date('2027-01-01'),
  valid_until: date('2027-12-31'),
  prior_year_turnover: new Prisma.Decimal(800_000),
  turnover_year: 2026,
  ...overrides,
});

const recipient = (overrides: Record<string, unknown> = {}) => ({
  customer_type: 'B2B',
  established_in_germany: true,
  required_profile: null,
  pdf_consent_at: date('2027-01-02'),
  ...overrides,
});

const completeSellerFacts = {
  name: 'Werkstatt GmbH',
  address_street: 'Hauptstraße 1',
  address_zip: '10115',
  address_city: 'Berlin',
  vat_id: 'DE123456789',
  tax_number: null,
  iban: 'DE89370400440532013000',
  email: 'buchhaltung@example.com',
  phone: '+49 30 1234567',
  seller_contact_name: 'Erika Muster',
  electronic_address: 'rechnung@example.com',
  electronic_address_scheme: 'EM',
  payment_means_code: '58',
};

function seller(overrides: Record<string, unknown> = {}) {
  return {
    ...completeSellerFacts,
    country_iso: 'DE',
    eInvoiceSetting: null,
    eInvoiceApprovals: [approval()],
    eInvoiceRecipients: [recipient()],
    ...overrides,
  };
}

function issue(
  sellerRow: ReturnType<typeof seller> | null,
  options: {
    supply?: string;
    now?: string;
    type?: 'PRIVATE' | 'COMPANY';
    country?: string;
    documentProfile?: string;
    hasTradeIn?: boolean;
  } = {},
) {
  const findFirst = vi.fn().mockResolvedValue(sellerRow);
  const override = vi
    .fn()
    .mockResolvedValue(
      options.documentProfile
        ? { e_invoice_profile: options.documentProfile }
        : null,
    );
  return assertEInvoiceIssuanceAllowed(
    {
      legalEntity: { findFirst },
      invoiceEInvoiceOverride: { findFirst: override },
    } as unknown as Prisma.TransactionClient,
    {
      tenantId: 'tenant-1',
      legalEntityId: 'le-1',
      invoiceId: 'invoice-1',
      customer: {
        id: 'customer-1',
        type: options.type ?? 'COMPANY',
        address_country: options.country ?? 'DE',
      },
      supplyDate: date(options.supply ?? '2027-03-01'),
      taxMode: 'STANDARD',
      hasTradeIn: options.hasTradeIn,
      now: new Date(options.now ?? '2027-03-02T10:00:00.000Z'),
    },
  );
}

const rejects = (promise: Promise<unknown>, code: string) =>
  expect(promise).rejects.toMatchObject({ response: { code } });

const active = { entitled: true, enabled: true };

describe('assertEInvoiceIssuanceAllowed', () => {
  it('EI05: keeps the transitional PDF route with the feature off up to EUR 800,000 and until the approval expires', async () => {
    await expect(issue(seller())).resolves.toBeUndefined();

    await rejects(
      issue(
        seller({
          eInvoiceApprovals: [
            approval({ prior_year_turnover: new Prisma.Decimal(800_001) }),
          ],
        }),
      ),
      E_INVOICE_PROFILE_INACTIVE_CODE,
    );
    // The approval ran out: checked again against the day of transmission.
    await rejects(
      issue(seller(), { now: '2028-01-01T10:00:00.000Z' }),
      E_INVOICE_REVIEW_REQUIRED_CODE,
    );
    // A still valid approval does not extend the statutory window.
    await rejects(
      issue(
        seller({
          eInvoiceApprovals: [approval({ valid_until: date('2028-12-31') })],
        }),
        { now: '2028-01-01T10:00:00.000Z' },
      ),
      E_INVOICE_PROFILE_INACTIVE_CODE,
    );
  });

  it.each([
    ['switches off', null, []],
    ['switches on', active, []],
    [
      'switches on, approved as out of scope',
      active,
      [approval({ classification: 'OUT_OF_SCOPE' })],
    ],
  ])(
    'EI06: an Austrian sale without a recipient mandate is issued as usual (%s)',
    async (_name, eInvoiceSetting, eInvoiceApprovals) => {
      await expect(
        issue(
          seller({
            country_iso: 'AT',
            eInvoiceSetting,
            eInvoiceApprovals,
            eInvoiceRecipients: [],
          }),
          { country: 'AT' },
        ),
      ).resolves.toBeUndefined();
    },
  );

  const mandatory = [approval({ classification: 'MANDATORY_EN16931' })];

  it.each([
    ['no record at all', { eInvoiceApprovals: [], eInvoiceRecipients: [] }, {}],
    [
      'a consumer',
      { eInvoiceApprovals: mandatory, eInvoiceRecipients: [] },
      { type: 'PRIVATE' as const },
    ],
    [
      'a recipient established abroad',
      {
        eInvoiceApprovals: mandatory,
        eInvoiceRecipients: [recipient({ established_in_germany: false })],
      },
      {},
    ],
    [
      'a supply before the obligation',
      {
        eInvoiceApprovals: [approval({ valid_from: date('2025-01-01') })],
      },
      { supply: '2024-12-31' },
    ],
    [
      'a supply before 2025 under a mandatory approval',
      { eInvoiceApprovals: mandatory },
      { supply: '2024-12-15' },
    ],
    [
      'the current version while a newer one has not started',
      {
        eInvoiceApprovals: [
          approval(),
          approval({
            version: 2,
            classification: 'MANDATORY_EN16931',
            valid_from: date('2027-07-01'),
          }),
        ],
      },
      {},
    ],
    [
      'the 2025-2026 window on its last day',
      { eInvoiceApprovals: [approval({ valid_from: date('2025-01-01') })] },
      { supply: '2025-05-01', now: '2026-12-31T12:00:00.000Z' },
    ],
  ])('lets through %s', async (_name, overrides, options) => {
    await expect(issue(seller(overrides), options)).resolves.toBeUndefined();
  });

  it.each([
    [
      'a covered B2B sale under the obligation',
      { eInvoiceApprovals: mandatory },
      {},
      E_INVOICE_PROFILE_INACTIVE_CODE,
    ],
    [
      'the same with the feature on, but no activated profile',
      { eInvoiceApprovals: mandatory, eInvoiceSetting: active },
      {},
      E_INVOICE_PROFILE_UNSUPPORTED_CODE,
    ],
    [
      'the 2025-2026 window after Berlin midnight',
      { eInvoiceApprovals: [approval({ valid_from: date('2025-01-01') })] },
      { supply: '2026-05-01', now: '2026-12-31T23:30:00.000Z' },
      E_INVOICE_PROFILE_INACTIVE_CODE,
    ],
    [
      'a newer version that replaces the transition',
      {
        eInvoiceApprovals: [
          approval(),
          approval({ version: 2, classification: 'MANDATORY_EN16931' }),
        ],
      },
      {},
      E_INVOICE_PROFILE_INACTIVE_CODE,
    ],
    [
      'a newer, expired version over an older one that is still running',
      {
        eInvoiceApprovals: [
          approval(),
          approval({ version: 2, valid_until: date('2027-02-28') }),
        ],
      },
      {},
      E_INVOICE_REVIEW_REQUIRED_CODE,
    ],
    [
      'activation without any approval',
      { eInvoiceApprovals: [], eInvoiceSetting: active },
      {},
      E_INVOICE_REVIEW_REQUIRED_CODE,
    ],
    [
      'an unclassified business customer',
      { eInvoiceApprovals: mandatory, eInvoiceRecipients: [] },
      {},
      E_INVOICE_REVIEW_REQUIRED_CODE,
    ],
    [
      'a public buyer without a mandate',
      { eInvoiceRecipients: [recipient({ customer_type: 'B2G' })] },
      {},
      E_INVOICE_REVIEW_REQUIRED_CODE,
    ],
    [
      'an unknown establishment with a foreign address',
      {
        eInvoiceRecipients: [recipient({ established_in_germany: null })],
      },
      { country: 'AT' },
      E_INVOICE_REVIEW_REQUIRED_CODE,
    ],
    [
      'a missing consent',
      { eInvoiceRecipients: [recipient({ pdf_consent_at: null })] },
      {},
      E_INVOICE_REVIEW_REQUIRED_CODE,
    ],
    [
      'turnover of another year',
      { eInvoiceApprovals: [approval({ turnover_year: 2025 })] },
      {},
      E_INVOICE_REVIEW_REQUIRED_CODE,
    ],
    [
      'a supply after 2027',
      {
        eInvoiceApprovals: [approval({ valid_until: date('2028-12-31') })],
      },
      { supply: '2028-01-02', now: '2028-01-03T10:00:00.000Z' },
      E_INVOICE_PROFILE_INACTIVE_CODE,
    ],
  ])('rejects %s', async (_name, overrides, options, code) => {
    await rejects(issue(seller(overrides), options), code);
  });

  const xrechnungOnly = { seller_contact_name: null };
  const activeSeller = {
    eInvoiceSetting: active,
    eInvoiceApprovals: [approval({ classification: 'MANDATORY_EN16931' })],
  };

  it.each([
    ['BT-41', xrechnungOnly],
    ['BT-84', { iban: null }],
  ])(
    'stops an activated XRechnung seller without %s',
    async (_field, removed) => {
      await rejects(
        issue(
          seller({
            ...activeSeller,
            eInvoiceRecipients: [
              recipient({ required_profile: 'XRECHNUNG_CII_3_0' }),
            ],
            ...removed,
          }),
        ),
        'E_INVOICE_SELLER_DATA_INCOMPLETE',
      );
    },
  );

  it.each([
    [
      'the draft override asks for XRechnung',
      { preferred_profile: null },
      'XRECHNUNG_CII_3_0',
      'E_INVOICE_SELLER_DATA_INCOMPLETE',
    ],
    [
      'the recipient prefers XRechnung',
      { preferred_profile: 'XRECHNUNG_CII_3_0' },
      undefined,
      'E_INVOICE_SELLER_DATA_INCOMPLETE',
    ],
    [
      'the mandate wins over the draft override',
      { required_profile: 'ZUGFERD_EN16931' },
      'XRECHNUNG_CII_3_0',
      E_INVOICE_PROFILE_UNSUPPORTED_CODE,
    ],
  ])(
    'checks the rules of the effective profile: %s',
    async (_name, facts, documentProfile, code) => {
      await rejects(
        issue(
          seller({
            ...activeSeller,
            ...xrechnungOnly,
            eInvoiceRecipients: [recipient(facts)],
          }),
          { documentProfile },
        ),
        code,
      );
    },
  );

  it('does not find a legal entity of another tenant', async () => {
    await expect(issue(null)).rejects.toThrow('Legal entity not found');
  });

  it('AUT-4507: refuses a trade-in only where the document must be structured', async () => {
    await expect(
      issue(seller(), { hasTradeIn: true }),
    ).resolves.toBeUndefined();

    await rejects(
      issue(
        seller({
          eInvoiceSetting: active,
          eInvoiceRecipients: [
            recipient({ required_profile: 'XRECHNUNG_3_0' }),
          ],
        }),
        { hasTradeIn: true },
      ),
      'E_INVOICE_TRADE_IN_UNSUPPORTED',
    );
  });
});
