import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  balanceBreak,
  fileBalances,
  type BalancePeriod,
} from './bank-statement-balances.js';
import { parseCamt053 } from './camt053.parser.js';

const bal = (code: string, amount: string, dir = 'CRDT', sub = '') =>
  `<Bal><Tp><CdOrPrtry><Cd>${code}</Cd></CdOrPrtry>${sub ? `<SubTp><Cd>${sub}</Cd></SubTp>` : ''}</Tp><Amt Ccy="EUR">${amount}</Amt><CdtDbtInd>${dir}</CdtDbtInd></Bal>`;

const entry = (amount: string, dir = 'CRDT', ccy = 'EUR') =>
  `<Ntry><Amt Ccy="${ccy}">${amount}</Amt><CdtDbtInd>${dir}</CdtDbtInd><BookgDt><Dt>2026-11-10</Dt></BookgDt><AcctSvcrRef>R-${amount}-${dir}</AcctSvcrRef></Ntry>`;

const stmt = (body: string) =>
  `<Stmt><Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>${body}</Stmt>`;

const page = (number: number, last: boolean) =>
  `<StmtPgntn><PgNb>${number}</PgNb><LastPgInd>${last}</LastPgInd></StmtPgntn>`;

const file = (statements: string, header = '') =>
  parseCamt053(
    `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt>${header}${statements}</BkToCstmrStmt></Document>`,
  ).statements;

describe('fileBalances (AUT-2926)', () => {
  it('reports the amount missing between opening, bookings and closing balance', () => {
    const statements = file(
      stmt(bal('OPBD', '1000.00') + bal('CLBD', '5000.00') + entry('100.00')),
    );
    expect(fileBalances(statements)).toEqual({
      opening: '1000.00',
      closing: '5000.00',
      difference: '3900.00',
    });
  });

  it('is zero when it adds up, with debit balances and PRCD as opening', () => {
    const statements = file(
      stmt(
        bal('PRCD', '50.00', 'DBIT') +
          bal('CLBD', '20.00') +
          entry('100.00') +
          entry('30.00', 'DBIT'),
      ),
    );
    expect(fileBalances(statements)).toEqual({
      opening: '-50.00',
      closing: '20.00',
      difference: '0.00',
    });
  });

  it('has nothing to check for a file without balances', () => {
    expect(fileBalances(file(stmt(entry('100.00'))))).toEqual({
      opening: null,
      closing: null,
      difference: null,
    });
  });

  it('ignores unreadable balances and does not add up foreign currency', () => {
    expect(
      fileBalances(file(stmt(bal('OPBD', 'abc') + bal('CLBD', '5.00')))),
    ).toEqual({ opening: null, closing: '5.00', difference: null });
    expect(
      fileBalances(
        file(
          stmt(
            bal('OPBD', '0.00') +
              bal('CLBD', '5.00') +
              entry('5.00', 'CRDT', 'CHF'),
          ),
        ),
      ).difference,
    ).toBeNull();
  });

  it('orders statements without FrToDt by their booking days', () => {
    const later = stmt(
      bal('OPBD', '1100.00') +
        bal('CLBD', '1150.00') +
        entry('50.00').replace('2026-11-10', '2026-11-11'),
    );
    const earlier = stmt(
      bal('OPBD', '1000.00') + bal('CLBD', '1100.00') + entry('100.00'),
    );
    expect(fileBalances(file(later + earlier))).toEqual({
      opening: '1000.00',
      closing: '1150.00',
      difference: '0.00',
    });
  });

  it('checks all pages of one statement together, ignoring interim balances', () => {
    const statements = file(
      stmt(
        page(1, false) +
          bal('OPBD', '1000.00') +
          bal('CLBD', '1100.00', 'CRDT', 'INTM') +
          entry('100.00'),
      ) +
        stmt(
          page(2, true) +
            bal('OPBD', '1100.00', 'CRDT', 'INTM') +
            bal('CLBD', '1150.00') +
            entry('50.00'),
        ),
    );
    expect(fileBalances(statements)).toEqual({
      opening: '1000.00',
      closing: '1150.00',
      difference: '0.00',
    });
  });

  it('does not warn for a file that is only one page of a statement', () => {
    const header =
      '<GrpHdr><MsgPgntn><PgNb>2</PgNb><LastPgInd>true</LastPgInd></MsgPgntn></GrpHdr>';
    const statements = file(
      stmt(bal('OPBD', '1000.00') + bal('CLBD', '5000.00') + entry('100.00')),
      header,
    );
    expect(fileBalances(statements)).toEqual({
      opening: null,
      closing: '5000.00',
      difference: null,
    });
  });
});

describe('balanceBreak (AUT-2926)', () => {
  const period = (
    id: string,
    from: number,
    to: number,
    opening: number | null,
    closing: number | null,
  ): BalancePeriod => ({
    id,
    booking_from: new Date(Date.UTC(2026, 0, from)),
    booking_to: new Date(Date.UTC(2026, 0, to)),
    opening_balance: opening === null ? null : new Prisma.Decimal(opening),
    closing_balance: closing === null ? null : new Prisma.Decimal(closing),
  });
  const previous = period('a', 1, 5, 0, 500);

  it('returns the difference to the previous closing balance', () => {
    expect(balanceBreak(period('b', 6, 9, 800, 900), [previous])).toBe(
      '300.00',
    );
  });

  it('is quiet when the statement continues the previous one', () => {
    expect(balanceBreak(period('b', 5, 9, 500, 900), [previous])).toBeNull();
    // Two statements ending the same day: either may be the previous one.
    expect(
      balanceBreak(period('b', 6, 9, 500, 900), [
        period('x', 5, 5, 0, 1),
        previous,
      ]),
    ).toBeNull();
  });

  const november = period('nov', 1, 30, 900, 1000);
  it.each([
    {
      name: 'overlapping date-range exports',
      item: period('b', 40, 50, 1300, 1600),
      others: [november, period('a', 31, 45, 1000, 1500)],
      expected: null,
    },
    {
      name: 'a monthly statement after the daily one of its first day',
      item: period('month', 31, 61, 1000, 1500),
      others: [november, period('day', 31, 31, 1000, 1100)],
      expected: null,
    },
    {
      name: 'a daily statement on the start day and nothing before it',
      item: period('month', 31, 61, 1000, 1500),
      others: [period('day', 31, 31, 1000, 1100)],
      expected: null,
    },
    {
      name: 'a gap although a daily statement exists for the start day',
      item: period('month', 31, 61, 1200, 1500),
      others: [november, period('day', 31, 31, 1200, 1300)],
      expected: '200.00',
    },
    {
      name: 'the second statement of one day',
      item: period('b', 31, 33, 1100, 1500),
      others: [november, period('day', 31, 31, 1000, 1100)],
      expected: null,
    },
  ])('judges $name', ({ item, others, expected }) => {
    expect(balanceBreak(item, others)).toBe(expected);
  });

  it('is quiet without balances, predecessor, or for the same period again', () => {
    expect(balanceBreak(period('b', 6, 9, null, 9), [previous])).toBeNull();
    expect(balanceBreak(period('b', 6, 9, 800, 9), [])).toBeNull();
    // A statement without balances in between cannot be checked against.
    expect(
      balanceBreak(period('b', 6, 9, 800, 9), [
        previous,
        period('n', 5, 6, null, null),
      ]),
    ).toBeNull();
    expect(
      balanceBreak(period('b', 5, 5, 800, 9), [period('dup', 5, 5, 0, 1)]),
    ).toBeNull();
  });
});
