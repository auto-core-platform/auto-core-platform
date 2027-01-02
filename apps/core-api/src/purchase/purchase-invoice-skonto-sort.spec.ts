import { describe, expect, it } from 'vitest';
import { toListRowWithPaymentSummary } from './purchase-invoice-payment.helpers.js';
import {
  findAcrossBuckets,
  skontoDeadlineSortBuckets,
} from './purchase-invoice-skonto-sort.js';

const DAY_MS = 86_400_000;
const day = (offset: number) => {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Vienna',
  }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00.000Z`) + offset * DAY_MS);
};

describe('skonto_amount of a list row (AUT-2766)', () => {
  const bill = {
    total_amount: '3000.25',
    status: 'POSTED',
    skonto_percent: '2.00',
    skonto_deadline: day(0),
    payments: [],
    lines: [],
  };

  it.each([
    ['today', 0],
    ['tomorrow', 1],
    ['in 8 days', 8],
  ])(
    'WHEN the deadline is %s THEN the amount is total x percent, rounded to cents',
    (_label, offset) => {
      expect(
        toListRowWithPaymentSummary({ ...bill, skonto_deadline: day(offset) })
          .skonto_amount,
      ).toBe('60.01');
    },
  );

  it.each([
    ['the deadline was yesterday', { skonto_deadline: day(-1) }],
    ['the bill is a draft', { status: 'DRAFT' }],
    ['the bill has no Skonto', { skonto_percent: null }],
    ['the bill has no deadline', { skonto_deadline: null }],
    [
      'a part payment exists',
      { payments: [{ amount: '10.00', discount_amount: '0.00' }] },
    ],
  ])('WHEN %s THEN there is no amount', (_label, override) => {
    expect(
      toListRowWithPaymentSummary({ ...bill, ...override }).skonto_amount,
    ).toBeNull();
  });
});

describe('Skonto deadline sort (AUT-2766)', () => {
  const now = new Date('2030-05-10T12:00:00.000Z');
  const today = new Date('2030-05-10T00:00:00.000Z');
  const where = { tenant_id: 't1' };

  it.each([
    ['asc', 'desc'],
    ['desc', 'asc'],
  ] as const)(
    'WHEN sorted %s THEN running come first, then expired %s, then bills without Skonto, all tenant scoped',
    (order, reverse) => {
      expect(skontoDeadlineSortBuckets(where, order, now)).toEqual([
        {
          where: { AND: [where, { skonto_deadline: { gte: today } }] },
          orderBy: [{ skonto_deadline: order }, { id: order }],
        },
        {
          where: { AND: [where, { skonto_deadline: { lt: today } }] },
          orderBy: [{ skonto_deadline: reverse }, { id: reverse }],
        },
        {
          where: { AND: [where, { skonto_deadline: null }] },
          orderBy: [{ skonto_deadline: order }, { id: order }],
        },
      ]);
    },
  );

  const groups = [['r1', 'r2', 'r3'], ['e1', 'e2'], ['n1']];
  const buckets = skontoDeadlineSortBuckets(where, 'asc', now);
  const pageOf = (skip: number, take: number) =>
    findAcrossBuckets(
      buckets,
      { skip, take },
      {
        count: (bucketWhere) =>
          Promise.resolve(
            groups[buckets.findIndex((b) => b.where === bucketWhere)].length,
          ),
        findMany: (bucket, from, size) =>
          Promise.resolve(
            groups[buckets.indexOf(bucket)].slice(from, from + size),
          ),
      },
    );

  it.each([
    [0, ['r1', 'r2']],
    [2, ['r3', 'e1']],
    [4, ['e2', 'n1']],
    [6, []],
  ])(
    'WHEN the page starts at row %i THEN it continues across the groups without gaps',
    async (skip, rows) => {
      await expect(pageOf(skip, 2)).resolves.toEqual([rows, 6]);
    },
  );
});
