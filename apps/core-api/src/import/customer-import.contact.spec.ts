import { describe, expect, it } from 'vitest';
import errorsDe from '../../../../locales/de/errors.json' with { type: 'json' };
import errorsEn from '../../../../locales/en/errors.json' with { type: 'json' };
import { resolveCustomerCountry } from './customer-import.contact.js';
import { normalizeCustomerRow } from './customer-import.logic.js';

const mapping = {
  external_id: 'external_id',
  type: 'type',
  company_name: 'company_name',
  first_name: 'first_name',
  last_name: 'last_name',
  email: 'email',
  phone: 'phone',
  phone_mobile: 'phone_mobile',
  phone_work: 'phone_work',
  vat_id: 'vat_id',
  address_country: 'address_country',
};

function normalize(
  cells: Record<string, string>,
  options: { invalid_vat_as_error?: boolean } = {},
) {
  return normalizeCustomerRow(
    { external_id: 'K-1', first_name: 'Anna', last_name: 'Muster', ...cells },
    mapping,
    options,
  );
}

describe('customer import: country, e-mail, phone and type (AUT-3489)', () => {
  it.each([
    ['Österreich', 'AT'],
    ['A', 'AT'],
    ['at', 'AT'],
    ['D', 'DE'],
    ['Deutschland', 'DE'],
    ['CH', 'CH'],
    ['Schweiz', 'CH'],
    ['I', 'IT'],
    ['Schweden', 'SE'],
    ['united kingdom', 'GB'],
    ['UK', 'GB'],
  ])('converts country %o to %s', (input, expected) => {
    const result = normalize({ address_country: input });
    expect(result.row?.address_country).toBe(expected);
    expect(result.warnings).toEqual([]);
  });

  it.each(['XX', 'ZZ', 'EU', 'Nirgendwo'])(
    'does not know country %o',
    (input) => {
      expect(resolveCustomerCountry(input)).toBeNull();
    },
  );

  it.each([
    [
      'address_country',
      'XX',
      'address_country',
      'IMPORT_CUSTOMER_COUNTRY_UNKNOWN',
    ],
    ['email', 'keineemail', 'email', 'IMPORT_CUSTOMER_EMAIL_INVALID'],
    ['phone', 'kein telefon', 'phone', 'IMPORT_CUSTOMER_PHONE_INVALID'],
  ] as const)(
    'warns about %s %o and does not store it',
    (column, value, field, code) => {
      const result = normalize({ [column]: value });
      expect(result.issues).toEqual([]);
      expect(result.row?.[field]).toBeNull();
      expect(result.warnings).toEqual([
        expect.objectContaining({ code, field }),
      ]);
    },
  );

  it.each([
    ['H', 'HU12345678', false],
    ['H', 'HU12345678', true],
    ['SLO', 'SI12345678', false],
    ['SLO', 'SI12345678', true],
  ])(
    'keeps the UID of unknown country %o (%s, strict: %o)',
    (country, vatId, strict) => {
      const result = normalize(
        { address_country: country, vat_id: vatId },
        { invalid_vat_as_error: strict },
      );
      expect(result.issues).toEqual([]);
      expect(result.row).toMatchObject({
        address_country: null,
        vat_id: vatId,
      });
      expect(result.warnings.map((w) => w.code)).toEqual([
        'IMPORT_CUSTOMER_COUNTRY_UNKNOWN',
      ]);
    },
  );

  it('keeps a valid e-mail and a phone number with a note', () => {
    const result = normalize({
      email: ' Anna@Example.com ',
      phone: '0664 1234567 (privat)',
    });
    expect(result.row).toMatchObject({
      email: 'anna@example.com',
      phone: '0664 1234567 (privat)',
    });
    expect(result.warnings).toEqual([]);
  });

  it('reads one number per kind and drops a cell without a digit (AUT-4905)', () => {
    const result = normalize({
      phone_mobile: ' 0664 1234567 ',
      phone_work: 'keine',
    });
    expect(result.row).toMatchObject({
      phone: null,
      phone_mobile: '0664 1234567',
    });
    expect(result.row).not.toHaveProperty('phone_work');
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'IMPORT_CUSTOMER_PHONE_INVALID',
        field: 'phone_work',
      }),
    ]);
  });

  it('leaves empty cells empty without a warning', () => {
    const result = normalize({ email: '', phone: '', address_country: '' });
    expect(result.row).toMatchObject({
      email: null,
      phone: null,
      address_country: null,
    });
    expect(result.warnings).toEqual([]);
  });

  it('imports an unknown type with a company name as a company', () => {
    const result = normalize({
      type: 'GmbH',
      company_name: 'Muster GmbH',
      first_name: '',
      last_name: '',
    });
    expect(result.row).toMatchObject({
      type: 'COMPANY',
      company_name: 'Muster GmbH',
      first_name: '',
      last_name: '',
    });
    expect(result.warnings.map((w) => w.code)).toEqual([
      'IMPORT_CUSTOMER_TYPE_UNKNOWN_COMPANY',
    ]);
  });

  it('keeps an unknown type without a company name private', () => {
    const result = normalize({ type: 'Gewerbe' });
    expect(result.row?.type).toBe('PRIVATE');
    expect(result.warnings.map((w) => w.code)).toEqual([
      'IMPORT_CUSTOMER_TYPE_UNKNOWN',
    ]);
  });

  it.each([
    [
      'IMPORT_CUSTOMER_COUNTRY_UNKNOWN',
      'Unbekanntes Land – nicht übernommen.',
      'Unknown country – value not imported.',
    ],
    [
      'IMPORT_CUSTOMER_EMAIL_INVALID',
      'E-Mail ungültig – nicht übernommen.',
      'Invalid email – value not imported.',
    ],
    [
      'IMPORT_CUSTOMER_PHONE_INVALID',
      'Telefonnummer ohne Ziffer – nicht übernommen.',
      'Phone number has no digit – not imported.',
    ],
    [
      'IMPORT_CUSTOMER_TYPE_UNKNOWN_COMPANY',
      'Kundentyp unbekannt – als Firma importiert.',
      'Unknown customer type – imported as company.',
    ],
  ] as const)('shows %s in German and English', (code, de, en) => {
    expect(errorsDe.codes[code]).toBe(de);
    expect(errorsEn.codes[code]).toBe(en);
  });
});
