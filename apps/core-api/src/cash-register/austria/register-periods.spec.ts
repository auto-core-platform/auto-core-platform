import { describe, expect, it } from 'vitest';
import {
  annualReceiptState,
  missingMonthlyReceipts,
  monthToOpen,
  periodReceiptId,
  viennaDayEnd,
  viennaDayStart,
  type CloseReceipt,
} from './register-periods.js';

const close = (
  type: 'MONTHLY_CLOSE' | 'YEARLY_CLOSE',
  at: string,
  check: CloseReceipt['check_result'] = 'OK',
): CloseReceipt => ({
  receipt_type: type,
  signed_at: new Date(at),
  check_result: check,
});

// All dates here are pure inputs: every function takes its own `now`.
describe('register periods (AUT-4500)', () => {
  const inUse = new Date('2026-03-10T09:00:00Z');

  it('takes Austrian days, also across the UTC date line', () => {
    expect(viennaDayStart('2027-01-01').toISOString()).toBe(
      '2026-12-31T23:00:00.000Z',
    );
    expect(viennaDayEnd('2026-07-01').toISOString()).toBe(
      '2026-07-01T21:59:59.000Z',
    );
  });

  it('opens January for the annual receipt once the month has begun in Austria and in UTC', () => {
    const lastYear = [close('MONTHLY_CLOSE', '2026-12-02T08:00:00Z')];
    const monthAt = (instant: string) =>
      monthToOpen(inUse, lastYear, new Date(instant));
    expect(monthAt('2026-12-31T22:30:00Z')).toBeNull();
    // 00:30 on 1 January in Vienna, still December in UTC.
    expect(monthAt('2026-12-31T23:30:00Z')).toBeNull();
    expect(monthAt('2027-01-01T00:17:00Z')).toBe('2027-01');
  });

  it('opens nothing once the month has its close, or in the first month of use', () => {
    const now = new Date('2026-05-03T08:00:00Z');
    const closed = [close('MONTHLY_CLOSE', '2026-05-01T06:00:00Z')];
    expect(monthToOpen(inUse, closed, now)).toBeNull();
    expect(monthToOpen(now, [], now)).toBeNull();
  });

  it('still asks for the annual receipt in February when January passed without it', () => {
    const receipts = [close('MONTHLY_CLOSE', '2027-02-01T08:00:00Z')];
    expect(monthToOpen(inUse, receipts, new Date('2027-02-03T08:00:00Z'))).toBe(
      '2027-02',
    );
  });

  it('warns about the annual receipt from 15 January until its check is positive', () => {
    const state = (day: string, receipts: CloseReceipt[] = []) =>
      annualReceiptState(inUse, receipts, new Date(`${day}T10:00:00Z`));
    expect(state('2027-01-14')).toEqual({
      year: 2026,
      check: 'MISSING',
      overdue: false,
    });
    expect(state('2027-01-15')).toMatchObject({ overdue: true });
    const pending = close('YEARLY_CLOSE', '2027-01-01T00:30:00Z', 'PENDING');
    expect(state('2027-01-20', [pending])).toMatchObject({
      check: 'PENDING',
      overdue: true,
    });
    const ok = close('YEARLY_CLOSE', '2027-01-01T00:30:00Z');
    expect(state('2027-03-01', [ok])).toMatchObject({
      check: 'OK',
      overdue: false,
    });
    // A register first used this year owes none for the year before.
    expect(state('2026-12-20')).toBeNull();
  });

  it('names the months one late close cannot stand for, without December', () => {
    const receipts = [
      close('MONTHLY_CLOSE', '2026-04-01T06:00:00Z'),
      // Three months without use, then one close only.
      close('MONTHLY_CLOSE', '2026-07-01T06:00:00Z'),
    ];
    expect(
      missingMonthlyReceipts(inUse, receipts, new Date('2026-07-05T08:00:00Z')),
    ).toEqual(['2026-05', '2026-06']);
  });

  it('gives one version 4 id per register and month', () => {
    const id = periodReceiptId('register-1', '2027-01-01');
    expect(id).toBe(periodReceiptId('register-1', '2027-01-01'));
    expect(id).not.toBe(periodReceiptId('register-1', '2027-01-02'));
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
