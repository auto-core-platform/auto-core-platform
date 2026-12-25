import { einvoiceProfiles } from '../finance/einvoice/einvoice-profile.registry.js';
import { isValidEmail, isValidIban } from '../site/legal-entity-seller.validation.js';

/** UNTDID 4461 codes ACP can fill completely: SEPA credit transfer, credit transfer, cash. */
export const E_INVOICE_PAYMENT_MEANS = ['58', '30', '10'] as const;

/** Codes that pay into an account and therefore need BT-84. */
const TRANSFER_CODES: readonly string[] = ['58', '30'];

/** Closed subset of the EAS code list (BT-34-1, BT-49-1). */
export const E_INVOICE_ADDRESS_SCHEMES = [
  'EM',
  '0204',
  '0088',
  '0060',
  '9930',
  '9914',
] as const;

export const E_INVOICE_PROFILE_CODES = einvoiceProfiles.map(
  (profile) => profile.profileCode,
);

export const E_INVOICE_SELLER_FIELDS = [
  'name',
  'address',
  'tax_id',
  'payment_means_code',
  'iban',
  'seller_contact_name',
  'phone',
  'email',
  'electronic_address',
] as const;

export type EInvoiceSellerField = (typeof E_INVOICE_SELLER_FIELDS)[number];

export type EInvoiceSellerFacts = {
  name: string | null;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  vat_id: string | null;
  tax_number: string | null;
  iban: string | null;
  email: string | null;
  phone: string | null;
  seller_contact_name: string | null;
  electronic_address: string | null;
  electronic_address_scheme: string | null;
  payment_means_code: string | null;
};

const filled = (value: string | null | undefined) => Boolean(value?.trim());

type Check = [EInvoiceSellerField, (seller: EInvoiceSellerFacts) => boolean];

const COMMON_CHECKS: Check[] = [
  ['name', (s) => filled(s.name)],
  [
    'address',
    (s) => [s.address_street, s.address_zip, s.address_city].every(filled),
  ],
  ['tax_id', (s) => filled(s.vat_id) || filled(s.tax_number)],
  [
    'payment_means_code',
    (s) =>
      (E_INVOICE_PAYMENT_MEANS as readonly string[]).includes(
        s.payment_means_code ?? '',
      ),
  ],
  [
    'iban',
    (s) =>
      !TRANSFER_CODES.includes(s.payment_means_code ?? '') ||
      (s.iban !== null && isValidIban(s.iban)),
  ],
];

/** BG-6 (BT-41 to BT-43) and BT-34, which only XRechnung requires. */
const XRECHNUNG_CHECKS: Check[] = [
  ['seller_contact_name', (s) => filled(s.seller_contact_name)],
  ['phone', (s) => filled(s.phone)],
  ['email', (s) => s.email !== null && isValidEmail(s.email)],
  [
    'electronic_address',
    (s) =>
      filled(s.electronic_address) && filled(s.electronic_address_scheme),
  ],
];

/** The seller facts that are missing for any of the profiles. */
export function missingSellerFields(
  seller: EInvoiceSellerFacts,
  profileCodes: readonly string[],
): EInvoiceSellerField[] {
  const checks = profileCodes.includes('XRECHNUNG_CII_3_0')
    ? [...COMMON_CHECKS, ...XRECHNUNG_CHECKS]
    : COMMON_CHECKS;
  return checks.filter(([, ok]) => !ok(seller)).map(([field]) => field);
}

export const E_INVOICE_SELLER_SELECT = {
  name: true,
  address_street: true,
  address_zip: true,
  address_city: true,
  vat_id: true,
  tax_number: true,
  iban: true,
  email: true,
  phone: true,
  seller_contact_name: true,
  electronic_address: true,
  electronic_address_scheme: true,
  payment_means_code: true,
} as const;
