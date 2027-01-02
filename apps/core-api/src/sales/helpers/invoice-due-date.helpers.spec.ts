import { describe, expect, it } from 'vitest';
import { resolveDueDateUpdate } from './invoice-due-date.helpers.js';

const invoiceDate = new Date('2026-12-14T12:00:00.000Z');

describe('resolveDueDateUpdate', () => {
  it('writes nothing when the request carries no due date', () => {
    expect(resolveDueDateUpdate(undefined, invoiceDate)).toEqual({});
  });

  it('stores a due date on or after the invoice date as set by hand', () => {
    expect(resolveDueDateUpdate('2026-12-14', invoiceDate)).toEqual({
      due_date: new Date('2026-12-14T12:00:00.000Z'),
      due_date_manual: true,
    });
  });

  it('resets to the default term with null', () => {
    expect(resolveDueDateUpdate(null, invoiceDate)).toEqual({
      due_date: new Date('2026-12-28T12:00:00.000Z'),
      due_date_manual: false,
    });
  });

  it.each([
    [
      'before the invoice date',
      '2026-12-13',
      'INVOICE_DUE_BEFORE_INVOICE_DATE',
    ],
    ['not a calendar date', '2026-02-30', 'INVOICE_DUE_DATE_INVALID'],
  ])('rejects a due date %s with its own code', (_label, input, code) => {
    expect(() => resolveDueDateUpdate(input, invoiceDate)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code }),
      }),
    );
  });
});
