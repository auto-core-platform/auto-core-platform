import { describe, expect, it, vi } from 'vitest';
import {
  customerPhones,
  dedupePhones,
  findStoredPhone,
  furtherPhonesField,
  isSamePhone,
  lockedPreferredPhoneColumns,
  preferredPhoneColumns,
  readFurtherPhones,
  toPhoneColumns,
  withPreferredPhone,
  type CustomerPhone,
} from './customer-phones.js';

const mobile: CustomerPhone = {
  phone: '0664 1234567',
  kind: 'MOBILE',
  note: null,
};
const work: CustomerPhone = {
  phone: '0316 555123',
  kind: 'WORK',
  note: 'Büro',
};
const home: CustomerPhone = { phone: '01 7654321', kind: 'HOME', note: null };

const stored = (further: unknown = [work]) => ({
  phone: mobile.phone,
  phone_kind: mobile.kind,
  phone_note: null,
  further_phones: further,
});

describe('customer phones (AUT-4905)', () => {
  it('reads stored entries in one key order and drops broken ones', () => {
    const read = readFurtherPhones([
      { note: ' Büro ', kind: 'WORK', phone: ' 0316 555123 ' },
      { phone: '01 7654321', kind: 'PAGER' },
      { phone: '  ' },
      null,
      'text',
    ]);

    expect(JSON.stringify(read)).toBe(
      JSON.stringify([work, { phone: '01 7654321', kind: null, note: null }]),
    );
    expect(readFurtherPhones({ phone: '1' })).toEqual([]);
  });

  it('tells "not loaded" from "none"', () => {
    expect(furtherPhonesField({})).toEqual({});
    expect(furtherPhonesField({ further_phones: [] })).toEqual({
      further_phones: [],
    });
    expect(() =>
      customerPhones({ ...stored(), further_phones: undefined }),
    ).toThrow('further_phones was not loaded');
  });

  it('lists the preferred number first', () => {
    expect(customerPhones(stored())).toEqual([mobile, work]);
    expect(customerPhones({ ...stored(), phone: null })).toEqual([work]);
  });

  it.each([
    ['+43 316 555123', '0316/555123', true],
    ['0043 (316) 555-123', '0316 555123', true],
    ['0316 555123', '0316 555124', false],
    ['Zentrale', ' Zentrale ', true],
    [null, '', false],
  ])('compares %o with %o as %o', (a, b, same) => {
    expect(isSamePhone(a, b)).toBe(same);
  });

  it('finds the stored spelling of a preferred or further number', () => {
    expect(findStoredPhone(stored(), '+43 316 555123')).toBe('0316 555123');
    expect(findStoredPhone(stored(), '+43 664 1234567')).toBe('0664 1234567');
    expect(findStoredPhone(stored(), '0699 1')).toBeNull();
  });

  it('writes the first entry as preferred and the search key of the others', () => {
    expect(toPhoneColumns([mobile, work, home])).toEqual({
      phone: '0664 1234567',
      phone_digits: '06641234567',
      phone_kind: 'MOBILE',
      phone_note: null,
      further_phones: [work, home],
      further_phone_digits: ' 0316555123 017654321 ',
    });
    expect(toPhoneColumns([])).toEqual({
      phone: null,
      phone_digits: null,
      phone_kind: null,
      phone_note: null,
      further_phones: [],
      further_phone_digits: null,
    });
  });

  it('replaces the preferred number, swaps with a known one and moves up when emptied', () => {
    const list = [mobile, work, home];
    expect(withPreferredPhone(list, '0699 1')).toEqual([
      { phone: '0699 1', kind: null, note: null },
      work,
      home,
    ]);
    expect(withPreferredPhone(list, '+43 1 7654321')).toEqual([
      { ...home, phone: '+43 1 7654321' },
      work,
      mobile,
    ]);
    expect(withPreferredPhone(list, null)).toEqual([work, home]);
  });

  it('keeps kind and note when only the spelling changes', () => {
    expect(preferredPhoneColumns(stored(), '+43 664 1234567')).toMatchObject({
      phone: '+43 664 1234567',
      phone_kind: 'MOBILE',
      further_phones: [work],
    });
  });

  it('dedupes on the national number and fills empty kind and note', () => {
    expect(
      dedupePhones([
        { phone: '+43 316 555123', kind: null, note: null },
        mobile,
        work,
      ]),
    ).toEqual([
      { phone: '+43 316 555123', kind: 'WORK', note: 'Büro' },
      mobile,
    ]);
  });

  it('computes the columns from the row it reads after the lock', async () => {
    const order: string[] = [];
    const findFirst = vi.fn(() => {
      order.push('read');
      return Promise.resolve(stored());
    });
    const tx = {
      $queryRaw: vi.fn(() => {
        order.push('lock');
        return Promise.resolve([]);
      }),
      customer: { findFirst },
    };

    const columns = await lockedPreferredPhoneColumns(
      tx as never,
      'tenant-1',
      'c-1',
      '0316 555123',
    );

    expect(order).toEqual(['lock', 'read']);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'c-1', tenant_id: 'tenant-1' } }),
    );
    expect(columns).toMatchObject({
      phone: '0316 555123',
      further_phones: [mobile],
    });
  });
});
