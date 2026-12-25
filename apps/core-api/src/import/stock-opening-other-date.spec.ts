import { TransactionType } from '@prisma/client';
import {
  findOtherOpeningDates,
  otherDateLedgerFilter,
  type OtherDatePosting,
} from './stock-opening-other-date.js';

const KEY = 'part-1|loc-1';
let seq = 0n;

function posting(
  quantity: string,
  date: string | null,
  locationId = 'loc-1',
): OtherDatePosting {
  seq += 1n;
  return {
    item_id: 'part-1',
    location_id: locationId,
    type: date ? TransactionType.INITIAL_BALANCE : TransactionType.ADJUSTMENT,
    reference_id: date ? `migration-opening:${date}` : 'MANUAL',
    quantity,
    seq,
  };
}

const opening = (quantity: string, date = '2026-03-01') =>
  posting(quantity, date);
const correction = (quantity: string) => posting(quantity, null);

describe('findOtherOpeningDates', () => {
  it('names the date of an opening that is still in stock', () => {
    expect(findOtherOpeningDates([opening('10')]).get(KEY)).toBe('2026-03-01');
  });

  it('is balanced by counter entries of the same date', () => {
    expect(findOtherOpeningDates([opening('10'), opening('-10')]).size).toBe(0);
  });

  it('is balanced by stock corrections booked after the opening', () => {
    expect(
      findOtherOpeningDates([opening('10'), correction('-4'), correction('-6')])
        .size,
    ).toBe(0);
  });

  it('stays unbalanced after a partial or reversed correction', () => {
    expect(
      findOtherOpeningDates([opening('10'), correction('-9.999')]).size,
    ).toBe(1);
    expect(
      findOtherOpeningDates([
        opening('10'),
        correction('-10'),
        correction('10'),
      ]).size,
    ).toBe(1);
  });

  it('ignores a correction booked before the opening', () => {
    expect(findOtherOpeningDates([correction('-10'), opening('10')]).size).toBe(
      1,
    );
  });

  it('names the date that still holds stock', () => {
    const dates = findOtherOpeningDates([
      opening('10', '2026-01-01'),
      opening('-10', '2026-01-01'),
      opening('5', '2026-02-01'),
    ]);
    expect(dates.get(KEY)).toBe('2026-02-01');
  });

  it('keeps locations apart', () => {
    const dates = findOtherOpeningDates([posting('10', '2026-03-01', 'loc-2')]);
    expect(dates.has(KEY)).toBe(false);
    expect(dates.get('part-1|loc-2')).toBe('2026-03-01');
  });

  it('excludes the current cutover date from the query', () => {
    expect(otherDateLedgerFilter('2026-04-01')[0]).toMatchObject({
      reference_id: {
        startsWith: 'migration-opening:',
        not: 'migration-opening:2026-04-01',
      },
    });
  });
});
