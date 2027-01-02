import { describe, expect, it } from 'vitest';
import { CashBusinessCase, CashMovementState, Prisma } from '@prisma/client';
import { businessDay, countRunning, CLOSING_LOCK_MS } from '../cash-day.js';
import {
  closingTotals,
  takenBack,
  terminalExpected,
  type PeriodMovement,
} from './closing-figures.js';

const money = (value: string | number) => new Prisma.Decimal(value);

function movement(
  amount: string,
  extra: Partial<PeriodMovement> & { kind?: 'CASH' | 'CARD' } = {},
): PeriodMovement {
  const { kind = 'CASH', ...rest } = extra;
  return {
    signing_state: CashMovementState.SIGNED,
    user_id: 'u1',
    takes_back_closing_id: null,
    lines: [
      {
        business_case: CashBusinessCase.FORDERUNGSAUFLOESUNG,
        amount: money(amount),
      },
    ],
    tenders: [{ kind, amount: money(amount) }],
    ...rest,
  };
}

describe('closingTotals', () => {
  it('WHEN a period has cash, card, drafts and failures THEN only booked money is summed', () => {
    const totals = closingTotals(
      [
        movement('100.00'),
        movement('50.00', { kind: 'CARD', user_id: 'u2' }),
        movement('20.00', {
          signing_state: CashMovementState.UNSIGNED_TSE_FAILURE,
        }),
        movement('30.00', { signing_state: CashMovementState.NOT_REQUIRED }),
        movement('999.00', { signing_state: CashMovementState.CANCELLED }),
      ],
      new Map([['u1', 'Kim']]),
    );

    expect(totals).toMatchObject({
      cash: '150.00',
      card: '50.00',
      unsignedCount: 1,
      movementCount: 4,
      cancelledCount: 1,
      businessCases: [
        { businessCase: 'FORDERUNGSAUFLOESUNG', amount: '200.00' },
      ],
      users: [
        { userId: 'u1', name: 'Kim', cash: '150.00', card: '0.00' },
        { userId: 'u2', name: null, cash: '0.00', card: '50.00' },
      ],
    });
  });

  it('A16: WHEN an Austrian receipt still waits for signing THEN the closing counts it as unsigned', () => {
    const totals = closingTotals(
      [
        movement('120.00', {
          signing_state: CashMovementState.UNSIGNED_REPLAY_PENDING,
        }),
      ],
      new Map(),
    );

    expect(totals).toMatchObject({ cash: '120.00', unsignedCount: 1 });
  });

  it('WHEN a payment kind of a closed day was corrected THEN the terminal total ignores it', () => {
    const card = terminalExpected([
      movement('80.00', { kind: 'CARD' }),
      movement('500.00', { kind: 'CARD', takes_back_closing_id: 'c1' }),
    ]);

    expect(card.toFixed(2)).toBe('80.00');
  });
});

describe('takenBack', () => {
  it.each([
    ['-500', '-500', '500.00'],
    ['500', '500', '-500.00'],
    ['-498', '-500', '498.00'],
    ['-502', '-500', '500.00'],
    ['0', '-500', '0.00'],
    ['5', '-500', '0.00'],
    ['-500', '0', '0.00'],
  ])(
    'WHEN %s is open and the till shifts %s THEN %s',
    (open, shift, result) => {
      expect(takenBack(money(open), money(shift)).toFixed(2)).toBe(result);
    },
  );
});

describe('business day and count lock', () => {
  it('WHEN it is past midnight in Berlin but not in UTC THEN the day is the Berlin one', () => {
    expect(businessDay(new Date('2024-01-01T23:30:00Z'), 'DE')).toBe(
      '2024-01-02',
    );
  });

  it('WHEN a count is left alone THEN it frees the register after the limit', () => {
    const now = new Date();
    const started = (ago: number) => ({
      closing_started_at: new Date(now.getTime() - ago),
    });

    expect(countRunning(started(0), now)).toBe(true);
    expect(countRunning(started(CLOSING_LOCK_MS), now)).toBe(false);
    expect(countRunning({ closing_started_at: null }, now)).toBe(false);
  });
});
