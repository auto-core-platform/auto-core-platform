import { describe, expect, it } from 'vitest';
import type { Vendor } from '@prisma/client';
import { findVendorConflicts } from './vendor-concurrency.js';

const stored = {
  iban: 'DE89370400440532013000',
  bic: null,
  address_city: 'Wien',
  address_country: 'AT',
  vat_id: 'ATU12345678',
  email: null,
  phone: '+43 1 1',
  contacts: [{ name: 'A', role: null, phone: null, email: null }],
} as unknown as Vendor;

describe('findVendorConflicts (AUT-3701)', () => {
  it('passes a field whose stored value is still the expected one, whatever the spelling', () => {
    expect(
      findVendorConflicts(
        stored,
        { iban: 'AT611904300234573201', addressCountry: 'DE', vatId: '' },
        {
          iban: 'de89 3704 0044 0532 0130 00',
          addressCountry: 'at',
          vatId: 'atu 1234 5678',
        },
      ),
    ).toEqual([]);
  });

  it('names every field somebody else changed to another value', () => {
    expect(
      findVendorConflicts(
        stored,
        {
          iban: 'AT611904300234573201',
          addressCity: 'Linz',
          contacts: [{ name: 'B' }],
        },
        {
          iban: 'GB82WEST12345698765432',
          addressCity: 'Graz',
          contacts: [],
        },
      ),
    ).toEqual(['iban', 'addressCity', 'contacts']);
  });

  it('passes when the other person wrote the same value', () => {
    expect(
      findVendorConflicts(stored, { phone: '+43 1 1' }, { phone: null }),
    ).toEqual([]);
  });

  it('checks only fields that are both sent and expected', () => {
    expect(
      findVendorConflicts(stored, { bic: 'BKAUATWW' }, { iban: 'x' }),
    ).toEqual([]);
    expect(findVendorConflicts(stored, { addressCity: 'Linz' }, {})).toEqual(
      [],
    );
  });
});
