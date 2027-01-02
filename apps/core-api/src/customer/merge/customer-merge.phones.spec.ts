import { describe, expect, it } from 'vitest';
import type { StoredCustomerPhones } from '../customer-phones.js';
import { mergeCustomerPhones } from './customer-merge.phones.js';

const entry = (phone: string, kind: string | null = null) => ({
  phone,
  kind,
  note: null,
});

function customer(
  phone: string | null,
  ...further: ReturnType<typeof entry>[]
): StoredCustomerPhones {
  return { phone, phone_kind: null, phone_note: null, further_phones: further };
}

describe('mergeCustomerPhones (AUT-4905)', () => {
  const source = customer('0664 1', entry('0664 2'), entry('0664 3'));
  const target = customer('0316 1', entry('0316 2'), entry('0316 3'));
  const numbers = (side: 'source' | 'target') =>
    mergeCustomerPhones(source, target, side).map((phone) => phone.phone);

  it('keeps all six numbers, the chosen preferred one first', () => {
    expect(numbers('target')).toEqual([
      '0316 1',
      '0664 1',
      '0316 2',
      '0316 3',
      '0664 2',
      '0664 3',
    ]);
    expect(numbers('source').slice(0, 2)).toEqual(['0664 1', '0316 1']);
  });

  it('lists a number of both records once and fills its kind from the other record', () => {
    expect(
      mergeCustomerPhones(
        customer('0664 1234567', entry('+43 316 555123', 'WORK')),
        customer('0316/555123'),
        'target',
      ),
    ).toEqual([
      { phone: '0316/555123', kind: 'WORK', note: null, side: 'target' },
      { phone: '0664 1234567', kind: null, note: null, side: 'source' },
    ]);
  });

  it('takes the other preferred number when the chosen record has none', () => {
    expect(
      mergeCustomerPhones(customer('0664 1234567'), customer(null), 'target'),
    ).toEqual([
      { phone: '0664 1234567', kind: null, note: null, side: 'source' },
    ]);
  });
});
