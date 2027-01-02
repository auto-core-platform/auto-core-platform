import { afterEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  assertReceiptInput,
  toReceivedOnDate,
} from './purchase-receipt-document.helpers.js';

// 2026-12-16 10:00 UTC is 11:00 in Vienna: today there is the 16th.
const NOW = new Date('2026-12-16T10:00:00.000Z');

function codeOf(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse();
  }
  return undefined;
}

describe('assertReceiptInput (AUT-2574 A9, A10)', () => {
  it('accepts today, tomorrow (time zone slack) and no date', () => {
    expect(
      codeOf(() => assertReceiptInput(1, '2026-12-16', NOW)),
    ).toBeUndefined();
    expect(
      codeOf(() => assertReceiptInput(1, '2026-12-17', NOW)),
    ).toBeUndefined();
    expect(codeOf(() => assertReceiptInput(1, undefined, NOW))).toBeUndefined();
  });

  it('rejects the day after tomorrow with PURCHASE_RECEIPT_DATE_IN_FUTURE', () => {
    expect(
      codeOf(() => assertReceiptInput(1, '2026-12-18', NOW)),
    ).toMatchObject({ code: 'PURCHASE_RECEIPT_DATE_IN_FUTURE' });
  });

  it('measures "tomorrow" in Vienna across the UTC midnight boundary', () => {
    const lateEvening = new Date('2026-12-16T23:30:00.000Z'); // 00:30 on the 17th in Vienna
    expect(
      codeOf(() => assertReceiptInput(1, '2026-12-18', lateEvening)),
    ).toBeUndefined();
    expect(
      codeOf(() => assertReceiptInput(1, '2026-12-19', lateEvening)),
    ).toMatchObject({ code: 'PURCHASE_RECEIPT_DATE_IN_FUTURE' });
  });

  it('rejects an empty receipt with PURCHASE_RECEIPT_ITEMS_REQUIRED', () => {
    expect(codeOf(() => assertReceiptInput(0, undefined, NOW))).toMatchObject({
      code: 'PURCHASE_RECEIPT_ITEMS_REQUIRED',
    });
  });
});

describe('toReceivedOnDate (AUT-4469)', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ['winter, first of the month', '2026-01-31T23:30:00.000Z', '2026-02-01'],
    ['summer, first of the month', '2026-06-30T22:30:00.000Z', '2026-07-01'],
  ])('defaults to the local day at 00:30 in %s', (_name, at, day) => {
    vi.useFakeTimers({ now: new Date(at) });
    expect(toReceivedOnDate(undefined)).toEqual(
      new Date(`${day}T00:00:00.000Z`),
    );
  });

  it('does not shift a given delivery day', () => {
    expect(toReceivedOnDate('2026-01-31')).toEqual(
      new Date('2026-01-31T00:00:00.000Z'),
    );
  });
});
