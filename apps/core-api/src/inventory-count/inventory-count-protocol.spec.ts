import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  buildProtocolLines,
  type ProtocolLineInput,
} from './inventory-count-protocol.js';

const D = (value: number | string) => new Prisma.Decimal(value);
const entry = (assumedZero = false, countedByName = 'Ben') => ({
  assumedZero,
  countedByName,
  countedAt: new Date('2026-12-31T09:00:00.000Z'),
});

function line(overrides: Partial<ProtocolLineInput> = {}): ProtocolLineInput {
  return {
    lineId: 'l-1',
    locationCode: 'A-01',
    sku: 'OIL',
    itemName: 'Engine oil',
    unit: 'l',
    expectedQty: D(20),
    countedQty: D('19.755'),
    difference: D('-0.245'),
    value: { unitValue: D('4.1234'), valueSource: 'AVG' },
    entries: [entry()],
    recountMissing: false,
    notBooked: false,
    ...overrides,
  };
}

const visible = { valuesVisible: true, valuation: 'FIXED' } as const;

describe('buildProtocolLines (AUT-3164)', () => {
  it('values the counted stock and the difference per line and sums the rounded lines', () => {
    const result = buildProtocolLines(
      [line(), line({ lineId: 'l-2', countedQty: D(3), difference: D(1) })],
      visible,
    );

    expect(result.lines[0]).toMatchObject({
      unit: 'l',
      stockValue: '81.46',
      differenceValue: '-1.01',
    });
    expect(result.totals).toEqual({
      stockValue: '93.83',
      surplusValue: '4.12',
      shortageValue: '-1.01',
      balanceValue: '3.11',
    });
  });

  it('marks an assumed 0 without a counter and a requested recount that is missing', () => {
    const result = buildProtocolLines(
      [
        line({ countedQty: D(0), entries: [entry(true, 'Closer')] }),
        line({ lineId: 'l-2', recountMissing: true }),
        line({ lineId: 'l-3', entries: [entry(), entry()] }),
        line({
          lineId: 'l-4',
          countedQty: null,
          difference: null,
          entries: [],
        }),
      ],
      visible,
    );

    expect(result.lines.map((row) => [row.countKind, row.recount])).toEqual([
      ['ASSUMED_ZERO', 'NONE'],
      ['COUNTED', 'MISSING'],
      ['COUNTED', 'DONE'],
      ['NOT_COUNTED', 'NONE'],
    ]);
    expect(result.lines[0].countedByName).toBeNull();
    expect(result).toMatchObject({
      assumedZeroCount: 1,
      recountMissingCount: 1,
      uncountedCount: 1,
    });
  });

  it('marks a line that posting left out for a follow-up recount (AUT-3152)', () => {
    const result = buildProtocolLines(
      [line({ notBooked: true, difference: null })],
      visible,
    );

    expect(result.lines[0]).toMatchObject({
      recount: 'NOT_BOOKED',
      differenceValue: null,
      stockValue: '81.46',
    });
    expect(result.notBookedCount).toBe(1);
  });

  it('counts lines without a valuation basis and leaves them out of the total', () => {
    const result = buildProtocolLines([line({ value: null })], visible);

    expect(result.unvaluedCount).toBe(1);
    expect(result.totals?.stockValue).toBe('0.00');
    expect(result.lines[0].stockValue).toBeNull();
  });

  it('returns no value at all without the right to purchase prices', () => {
    const result = buildProtocolLines([line()], {
      valuesVisible: false,
      valuation: 'FIXED',
    });

    expect(result.totals).toBeNull();
    expect(result.lines[0]).toMatchObject({
      countedQty: '19.755',
      unitValue: null,
      valueSource: null,
      stockValue: null,
      differenceValue: null,
    });
  });

  it('has no total stock value for a count posted before values were kept', () => {
    const result = buildProtocolLines([line()], {
      valuesVisible: true,
      valuation: 'NOT_RECORDED',
    });

    expect(result.totals?.stockValue).toBeNull();
    expect(result.lines[0].stockValue).toBeNull();
    expect(result.lines[0].differenceValue).toBe('-1.01');
  });

  it('is empty for a count without lines', () => {
    const result = buildProtocolLines([], visible);

    expect(result.lines).toEqual([]);
    expect(result.totals?.stockValue).toBe('0.00');
  });
});
