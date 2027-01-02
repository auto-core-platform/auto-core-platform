import { describe, expect, it } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  assertInvoiceDatesIssuable,
  assertInvoiceDaysInRange,
} from './invoice-date-plausibility.js';

const NOW = '2026-12-27';
const day = (value: string) => new Date(`${value}T12:00:00.000Z`);

describe('invoice date plausibility (AUT-3328)', () => {
  it.each(['0026-12-01', '2126-12-01', '2028-01-01', '2021-12-26'])(
    'refuses %s with a field issue',
    (value) => {
      expect(() =>
        assertInvoiceDaysInRange({ supplyDateFrom: value }, NOW),
      ).toThrow(BadRequestException);
      expect(() => assertInvoiceDaysInRange({ dueDate: value }, NOW)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'INVOICE_DATE_OUT_OF_RANGE',
            field_issues: [
              { field: 'dueDate', code: 'INVOICE_DATE_OUT_OF_RANGE' },
            ],
          }),
        }),
      );
    },
  );

  it('accepts the limits and empty dates', () => {
    expect(() =>
      assertInvoiceDaysInRange(
        { supplyDateFrom: '2021-12-27', dueDate: '2027-12-27' },
        NOW,
      ),
    ).not.toThrow();
    expect(() =>
      assertInvoiceDaysInRange(
        { supplyDateFrom: null, supplyDateTo: undefined },
        NOW,
      ),
    ).not.toThrow();
  });

  it.each([
    ['supply in the future', { supply_date_from: day('2026-12-28') }],
    ['supply end in the future', { supply_date_to: day('2026-12-28') }],
    ['supply older than 12 months', { supply_date_from: day('2025-12-26') }],
    [
      'hand-set due date after 180 days',
      { due_date: day('2027-06-26'), due_date_manual: true },
    ],
  ])('asks to confirm: %s', (_name, draft) => {
    expect(() => assertInvoiceDatesIssuable(draft, undefined, NOW)).toThrow(
      ConflictException,
    );
    expect(() => assertInvoiceDatesIssuable(draft, { confirmUnusualDates: true }, NOW)).not.toThrow();
  });

  it('needs no confirmation for usual dates or a due date from the payment terms', () => {
    expect(() =>
      assertInvoiceDatesIssuable(
        {
          supply_date_from: day('2025-12-27'),
          supply_date_to: day(NOW),
          due_date: day('2027-06-25'),
          due_date_manual: true,
        },
        undefined,
        NOW,
      ),
    ).not.toThrow();
    expect(() =>
      assertInvoiceDatesIssuable(
        { due_date: day('2027-09-01'), due_date_manual: false },
        undefined,
        NOW,
      ),
    ).not.toThrow();
  });

  it('refuses a stored impossible year on issue even when confirmed', () => {
    expect(() =>
      assertInvoiceDatesIssuable(
        { due_date: day('2126-12-01'), due_date_manual: true },
        { confirmUnusualDates: true },
        NOW,
      ),
    ).toThrow(BadRequestException);
  });
});
