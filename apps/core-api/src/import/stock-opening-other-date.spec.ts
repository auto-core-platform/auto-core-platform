import { describe, expect, it, vi } from 'vitest';
import { TransactionType } from '@prisma/client';
import {
  findOtherOpeningDates,
  loadLedgerHistory,
  type LedgerPosting,
} from './stock-opening-other-date.js';

const KEY = 'part-1|loc-1';
const CURRENT = '2026-04-01';
let seq = 0n;

function posting(
  quantity: string,
  type: TransactionType,
  extra: Partial<LedgerPosting> = {},
): LedgerPosting {
  seq += 1n;
  return {
    id: `tx-${seq}`,
    item_id: 'part-1',
    location_id: 'loc-1',
    type,
    reference_id: null,
    quantity,
    seq,
    reversal_of_transaction_id: null,
    movement_group_id: null,
    ...extra,
  };
}

const opening = (quantity: string, date = '2026-03-01', location = 'loc-1') =>
  posting(quantity, TransactionType.INITIAL_BALANCE, {
    reference_id: `migration-opening:${date}`,
    location_id: location,
  });
const correction = (quantity: string, extra: Partial<LedgerPosting> = {}) =>
  posting(quantity, TransactionType.ADJUSTMENT, extra);
const reversal = (of: LedgerPosting, extra: Partial<LedgerPosting> = {}) =>
  correction(String(-Number(of.quantity)), {
    reversal_of_transaction_id: of.id,
    ...extra,
  });
const sale = (quantity: string) =>
  posting(quantity, TransactionType.SALE_ISSUE);
const receipt = (quantity: string) =>
  posting(quantity, TransactionType.PURCHASE_RECEIPT);

/** Booked in list order, whatever order the postings were built in. */
const openDate = (postings: LedgerPosting[]) =>
  findOtherOpeningDates(
    postings.map((entry, index) => ({ ...entry, seq: BigInt(index) })),
    CURRENT,
  ).get(KEY) ?? null;

describe('findOtherOpeningDates', () => {
  it('names the date of an opening that is still in stock', () => {
    expect(openDate([opening('10')])).toBe('2026-03-01');
  });

  it('is balanced by counter entries of the same date', () => {
    expect(openDate([opening('10'), opening('-10')])).toBeNull();
  });

  it('is balanced by stock corrections, also while other stock is there', () => {
    expect(
      openDate([
        opening('10'),
        receipt('5'),
        correction('-4'),
        correction('-6'),
      ]),
    ).toBeNull();
  });

  it('accepts opening 10, sale 3, correction -7', () => {
    expect(openDate([opening('10'), sale('-3'), correction('-7')])).toBeNull();
  });

  it('refuses opening 10, sale 3 without a correction', () => {
    expect(openDate([opening('10'), sale('-3')])).toBe('2026-03-01');
  });

  it('is balanced once everything was sold', () => {
    expect(openDate([opening('10'), sale('-10'), receipt('4')])).toBeNull();
  });

  it('stays unbalanced after a partial correction', () => {
    expect(openDate([opening('10'), correction('-9.999')])).toBe('2026-03-01');
  });

  it('stays closed after a later positive correction', () => {
    expect(
      openDate([
        opening('10'),
        correction('-10'),
        opening('10', CURRENT),
        correction('2'),
      ]),
    ).toBeNull();
  });

  it('reopens when the balancing correction is reversed', () => {
    const out = correction('-10');
    expect(openDate([opening('10'), out, reversal(out)])).toBe('2026-03-01');
  });

  it('stays closed when a revaluation rebooks the balancing correction', () => {
    const out = correction('-10');
    const group = { movement_group_id: 'revaluation-1' };
    const rebooked = [reversal(out, group), correction('-10', group)];
    expect(openDate([opening('10'), out, ...rebooked])).toBeNull();
  });

  it('does not close on the intermediate step of a revaluation', () => {
    const found = correction('5');
    const group = { movement_group_id: 'revaluation-2' };
    expect(
      openDate([
        found,
        opening('10'),
        sale('-10'),
        reversal(found, group),
        correction('5', group),
      ]),
    ).toBe('2026-03-01');
  });

  const transfer = (quantity: string) =>
    posting(
      quantity,
      quantity.startsWith('-')
        ? TransactionType.TRANSFER_OUT
        : TransactionType.TRANSFER_IN,
    );

  it('refuses opening 10, transfer out 10, transfer in 10', () => {
    expect(openDate([opening('10'), transfer('-10'), transfer('10')])).toBe(
      '2026-03-01',
    );
  });

  it('refuses when a single piece of a picked part comes back', () => {
    expect(openDate([opening('1'), transfer('-1'), transfer('1')])).toBe(
      '2026-03-01',
    );
  });

  it('refuses after a reversed issue or a credit note return', () => {
    const issued = sale('-10');
    const back = posting('10', TransactionType.SALE_ISSUE, {
      reversal_of_transaction_id: issued.id,
    });
    expect(openDate([opening('10'), issued, back])).toBe('2026-03-01');
    expect(
      openDate([
        opening('10'),
        sale('-10'),
        { ...receipt('10'), credit_note_return: true },
      ]),
    ).toBe('2026-03-01');
  });

  it('refuses after a counter return before billing (AUT-4534)', () => {
    expect(openDate([opening('10'), sale('-10'), sale('10')])).toBe(
      '2026-03-01',
    );
  });

  it('refuses after a part of a workshop issue came back (AUT-4827)', () => {
    const workshop = (quantity: string) =>
      posting(quantity, TransactionType.WORKSHOP_CONSUMPTION);
    expect(openDate([opening('10'), workshop('-10'), workshop('4')])).toBe(
      '2026-03-01',
    );
  });

  it('accepts a replay when the return is booked after the new opening', () => {
    expect(
      openDate([
        opening('10'),
        transfer('-10'),
        opening('10', CURRENT),
        transfer('10'),
      ]),
    ).toBeNull();
  });

  it('reopens no more than left without a correction', () => {
    const counted = [opening('10'), sale('-3'), correction('-7')];
    expect(openDate([...counted, transfer('3'), correction('-3')])).toBeNull();
    expect(openDate([...counted, transfer('5'), correction('-3')])).toBeNull();
    expect(openDate([...counted, transfer('3'), correction('-2')])).toBe(
      '2026-03-01',
    );
  });

  it('remembers what was sold when a correction is revalued', () => {
    const out = correction('-7');
    const group = { movement_group_id: 'revaluation-3' };
    expect(
      openDate([
        opening('10'),
        sale('-3'),
        out,
        opening('10', CURRENT),
        reversal(out, group),
        correction('-7', group),
      ]),
    ).toBeNull();
  });

  it('waits for all bookings of a batch of revaluations', () => {
    const first = correction('4');
    const second = correction('4');
    const one = { movement_group_id: 'revaluation-4' };
    const two = { movement_group_id: 'revaluation-5' };
    expect(
      openDate([
        first,
        second,
        opening('10'),
        sale('-10'),
        reversal(first, one),
        reversal(second, two),
        correction('4', one),
        correction('4', two),
      ]),
    ).toBe('2026-03-01');
  });

  it('refuses correction +5, opening 3, reversal -5', () => {
    const trial = correction('5');
    expect(openDate([trial, opening('3'), reversal(trial)])).toBe('2026-03-01');
  });

  it('refuses correction +5, opening 3, revaluation -5/+5', () => {
    const trial = correction('5');
    const group = { movement_group_id: 'revaluation-6' };
    const revalued = correction('5', group);
    const history = [trial, opening('3'), reversal(trial, group), revalued];
    expect(openDate(history)).toBe('2026-03-01');
    expect(openDate([...history, reversal(revalued)])).toBe('2026-03-01');
  });

  it('ignores a correction booked before the opening', () => {
    expect(openDate([correction('10'), correction('-10'), opening('10')])).toBe(
      '2026-03-01',
    );
  });

  it('names the date that is still open, not the settled one', () => {
    expect(
      openDate([
        opening('10', '2026-01-01'),
        correction('-10'),
        opening('5', '2026-02-01'),
      ]),
    ).toBe('2026-02-01');
  });

  it('does not count the current cutover date as another one', () => {
    expect(openDate([opening('10', CURRENT)])).toBeNull();
  });

  it('keeps locations apart', () => {
    const dates = findOtherOpeningDates(
      [opening('10', '2026-03-01', 'loc-2')],
      CURRENT,
    );
    expect(dates.has(KEY)).toBe(false);
    expect(dates.get('part-1|loc-2')).toBe('2026-03-01');
  });
});

describe('loadLedgerHistory', () => {
  it('marks the receipts that a credit note of the tenant booked back', async () => {
    const receipts = [
      { ...receipt('1'), reference_id: 'CN-1' },
      { ...receipt('1'), reference_id: 'PO-1' },
    ];
    const db = {
      inventoryTransaction: {
        findMany: vi.fn().mockResolvedValue(receipts),
      },
      creditNote: {
        findMany: vi.fn().mockResolvedValue([{ credit_number: 'CN-1' }]),
      },
    };
    const history = await loadLedgerHistory(db as never, 'tenant-1', {});
    expect(history.map((p) => p.credit_note_return ?? false)).toEqual([
      true,
      false,
    ]);
    expect(db.creditNote.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          credit_number: { in: ['CN-1', 'PO-1'] },
        },
      }),
    );
  });
});
