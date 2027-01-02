import { describe, expect, it } from 'vitest';
import { customerPhoneWriteColumns } from './customer-phone-write.js';

const stored = (phone: string | null, ...further: string[]) => ({
  phone,
  phone_kind: null,
  phone_note: null,
  further_phones: further.map((number) => ({
    phone: number,
    kind: null,
    note: null,
  })),
});
const list = (...phones: string[]) => ({
  phone_numbers: phones.map((phone) => ({ phone })),
});

function refusal(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return (error as { getResponse: () => unknown }).getResponse();
  }
  throw new Error('The list was accepted.');
}

describe('customerPhoneWriteColumns (AUT-4905)', () => {
  const empty = stored(null);

  it('writes nothing when the edit names no number', () => {
    expect(customerPhoneWriteColumns(stored('0664 1234567'), {})).toBeNull();
  });

  it('refuses the same number twice, also in another spelling', () => {
    expect(
      refusal(() =>
        customerPhoneWriteColumns(empty, list('0316 555123', '+43 316 555123')),
      ),
    ).toMatchObject({
      code: 'CUSTOMER_PHONE_DUPLICATE',
      field_issues: [{ field: 'phone_numbers.1.phone', code: 'duplicate' }],
    });
  });

  it('refuses an invalid or empty number and names its place', () => {
    expect(
      refusal(() =>
        customerPhoneWriteColumns(empty, list('0664 1234567', 'abc', ' ')),
      ),
    ).toMatchObject({
      code: 'CUSTOMER_VALIDATION_FAILED',
      field_issues: [
        { field: 'phone_numbers.1.phone', code: 'invalid_phone' },
        { field: 'phone_numbers.2.phone', code: 'invalid_phone' },
      ],
    });
  });

  it('accepts a stored number that breaks the rule, but not a changed one', () => {
    const legacy = stored('0664 1234567', 'Zentrale');

    expect(
      customerPhoneWriteColumns(legacy, list('Zentrale', '0664 1234567')),
    ).toMatchObject({ phone: 'Zentrale' });
    expect(
      refusal(() => customerPhoneWriteColumns(legacy, list('Zentrale neu'))),
    ).toMatchObject({ code: 'CUSTOMER_VALIDATION_FAILED' });
  });

  it('allows five numbers; a longer list from a merge may shrink, not grow', () => {
    const numbers = (count: number) =>
      Array.from({ length: count }, (_, i) => `0664 123456${i}`);
    const [first, ...others] = numbers(7);
    const merged = stored(first, ...others);

    expect(
      customerPhoneWriteColumns(empty, list(...numbers(5)))?.further_phones,
    ).toHaveLength(4);
    expect(
      refusal(() => customerPhoneWriteColumns(empty, list(...numbers(6)))),
    ).toMatchObject({
      code: 'CUSTOMER_PHONE_LIMIT',
      field_issues: [{ field: 'phone_numbers', code: 'max_items' }],
    });
    expect(
      customerPhoneWriteColumns(merged, list(...numbers(6)))?.further_phones,
    ).toHaveLength(5);
    expect(
      refusal(() => customerPhoneWriteColumns(merged, list(...numbers(8)))),
    ).toMatchObject({ code: 'CUSTOMER_PHONE_LIMIT' });
  });
});
