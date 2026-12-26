import { Prisma } from '@prisma/client';
import type { ContractPurchase } from './ankaufvertrag-facts.js';

export const TENANT = 'tenant-a';
export const PURCHASE_ID = '00000000-0000-4000-8000-0000000000b1';

const PRIVATE_SELLER = {
  type: 'PRIVATE',
  company_name: null,
  first_name: 'Erika',
  last_name: 'Musterfrau',
  address_street: 'Beispielgasse 2',
  address_zip: '4020',
  address_city: 'Linz',
  address_country: 'AT',
  vat_id: null,
};

export const BUSINESS_SELLER = {
  name: 'Gebrauchtwagen Beispiel KG',
  address_street: 'Handelsweg 3',
  address_zip: '80331',
  address_city: 'München',
  address_country: 'DE',
  vat_id: 'DE123456789',
  // Never printed or frozen.
  iban: 'DE89370400440532013000',
};

/** A purchase with everything a contract needs; `country` picks the dealership. */
export function contractPurchase(
  overrides: Record<string, unknown> = {},
  country: 'AT' | 'DE' | 'CH' = 'AT',
): ContractPurchase {
  return {
    id: PURCHASE_ID,
    purchase_number: 'VP-2026-0007',
    status: 'DRAFT',
    acquisition_kind: 'DIRECT',
    seller_type: 'CUSTOMER',
    customer: PRIVATE_SELLER,
    vendor: null,
    vin: 'DEMOVIN0000000002',
    make: 'Demo',
    model: 'Kombi 2.0',
    year: 2019,
    plate: 'L-123 AB',
    color: 'Blau',
    mileage: 91200,
    first_registration_date: new Date('2019-03-04T00:00:00.000Z'),
    purchase_price: new Prisma.Decimal('11250'),
    payment_way: 'BANK_TRANSFER',
    loan_open: false,
    loan_bank: null,
    loan_amount: null,
    known_accidents: null,
    known_defects: null,
    key_count: 2,
    handed_over_documents: 'Zulassungsschein, Serviceheft',
    site: {
      legal_entity: {
        id: 'legal-1',
        name: 'Demo Autohaus GmbH',
        country_iso: country,
        address_street: 'Musterweg 1',
        address_line2: null,
        address_zip: '1010',
        address_city: 'Wien',
        vat_id: 'ATU12345678',
        registration_number: 'FN 123456a',
        iban: 'AT611904300234573201',
      },
    },
    ...overrides,
  } as unknown as ContractPurchase;
}

export const BRANDING = {
  schema_version: 1,
  profile_id: null,
  profile_revision: 0,
  preset_id: 'standard-v1',
  font_id: 'acp-sans-v1',
  tokens: {
    primary_color: '#1d4ed8',
    secondary_color: '#0f172a',
    header_band: 'none',
    footer_band: 'none',
    header_text: '',
    footer_text: '',
  },
  logo: null,
  resolved_at: '2026-01-02T03:04:05.000Z',
} as const;
