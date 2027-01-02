import { describe, expect, it, vi } from 'vitest';
import {
  vendorMatchText,
  vendorSearchMatch,
  vendorSearchMatchWhere,
} from './vendor-search.js';
import { resolveVendorSearchWhere } from './vendor-search-where.js';

const ROW = {
  name: 'Müller Teile GmbH',
  phone: '+43 1 234 56 78',
  contacts: [{ name: 'Petra Huber', phone: '0664 / 99 88 77' }],
  own_customer_number: 'KD-77-4711',
  vat_id: 'ATU12345675',
  address_street: 'Hauptstraße 5',
  address_zip: '4020',
  address_city: 'Linz',
  iban: 'AT611904300234573201',
};
const where = (text: string, iban = false) =>
  JSON.stringify(vendorSearchMatchWhere(text, { iban }));
const match = (text: string, iban = false) =>
  vendorSearchMatch(ROW, text, { iban });

describe('supplier search (AUT-3706)', () => {
  it('WHEN several words are typed THEN each must match on its own, in any order', () => {
    const { OR } = vendorSearchMatchWhere('GmbH Müller', { iban: false });
    expect(OR?.[0].AND).toHaveLength(2);
    expect(where('GmbH Müller')).toContain(
      '"search_key":{"contains":"muller"}',
    );
  });

  it('WHEN a number carries spaces or dashes THEN the compact form is searched', () => {
    expect(where('KD-77-4711')).toContain('"contains":"kd774711"');
    expect(where('+43 1 234')).toContain('"contains":"01234"');
  });

  it('WHEN the caller may not see bank details THEN the IBAN is never a condition', () => {
    expect(where('AT61 1904 3002 3457 3201')).not.toContain('"iban"');
    expect(where('AT61 1904 3002 3457 3201', true)).toContain(
      '"iban":{"contains":"AT611904300234573201"',
    );
  });

  it('WHEN the name explains the hit THEN no reason is given', () => {
    expect(match('muller teile')).toBeNull();
  });

  it.each([
    ['Huber', 'contact', 'Petra Huber'],
    ['KD774711', 'ownCustomerNumber', 'KD-77-4711'],
    ['0043 1 2345678', 'phone', '+43 1 234 56 78'],
    ['0664998877', 'contact', 'Petra Huber, 0664 / 99 88 77'],
    ['ATU 1234 5675', 'vatId', 'ATU12345675'],
    ['Linz', 'address', 'Hauptstraße 5, 4020 Linz'],
  ])('WHEN %s is typed THEN the reason is %s', (text, field, value) => {
    expect(match(text)).toEqual({ field, value });
  });

  it('WHEN the phone of a contact without a name matches THEN the reason has no stray comma (AUT-3713)', () => {
    const row = { ...ROW, contacts: [{ name: '', phone: '0664 / 11 22 33' }] };
    expect(vendorSearchMatch(row, '0664112233', { iban: false })).toEqual({
      field: 'contact',
      value: '0664 / 11 22 33',
    });
  });

  it('WHEN the IBAN matches THEN the reason is masked and needs the permission', () => {
    expect(match('AT611904300234573201')).toBeNull();
    const hit = match('AT611904300234573201', true);
    expect(hit?.field).toBe('iban');
    expect(hit?.value).not.toContain('1904300234');
    expect(vendorMatchText(match('Huber')!, 'de')).toBe(
      'Ansprechpartner Petra Huber',
    );
  });

  it.each([
    ['Bosh', [], true],
    ['Bosh', [{ id: 'v1' }], false],
    ['ATU12345675', [], false],
  ])(
    'WHEN %s finds %j THEN the phonetic fallback is %s',
    async (text, hits, phonetic) => {
      const findMany = vi.fn().mockResolvedValue(hits);
      const result = await resolveVendorSearchWhere(
        { vendor: { findMany } },
        { tenant_id: 't' },
        text,
        { iban: false },
      );
      expect(JSON.stringify(result).includes('phonetic_codes')).toBe(phonetic);
    },
  );
});
