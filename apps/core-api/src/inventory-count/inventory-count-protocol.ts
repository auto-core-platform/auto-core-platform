import { Prisma, type StockAdjustmentValueSource } from '@prisma/client';

import Decimal = Prisma.Decimal;

/** How a line's quantity came about (AUT-3164). */
export type ProtocolCountKind = 'COUNTED' | 'ASSUMED_ZERO' | 'NOT_COUNTED';

/**
 * NONE: one count. DONE: counted again. MISSING: a requested recount was never entered.
 * NOT_BOOKED: posting left the line out and moved it into a follow-up recount (AUT-3152).
 */
export type ProtocolRecount = 'NONE' | 'DONE' | 'MISSING' | 'NOT_BOOKED';

/** FIXED at posting, PROVISIONAL before it, NOT_RECORDED for counts posted before values were kept. */
export type ProtocolValuation = 'FIXED' | 'PROVISIONAL' | 'NOT_RECORDED';

export interface ProtocolValue {
  unitValue: Decimal;
  valueSource: StockAdjustmentValueSource;
}

export interface ProtocolLineInput {
  lineId: string;
  locationCode: string;
  sku: string;
  itemName: string;
  unit: string;
  /** Stock the counted quantity is compared with; null while unknown. */
  expectedQty: Decimal | null;
  countedQty: Decimal | null;
  difference: Decimal | null;
  value: ProtocolValue | null;
  /** Latest entry first. */
  entries: readonly {
    assumedZero: boolean;
    countedByName: string | null;
    countedAt: Date;
  }[];
  recountMissing: boolean;
  notBooked: boolean;
}

export interface ProtocolLine {
  lineId: string;
  locationCode: string;
  sku: string;
  itemName: string;
  unit: string;
  expectedQty: string | null;
  countedQty: string | null;
  difference: string | null;
  unitValue: string | null;
  valueSource: StockAdjustmentValueSource | null;
  stockValue: string | null;
  differenceValue: string | null;
  countKind: ProtocolCountKind;
  recount: ProtocolRecount;
  countedByName: string | null;
  countedAt: string | null;
}

export interface ProtocolTotals {
  stockValue: string;
  surplusValue: string;
  shortageValue: string;
  balanceValue: string;
}

const cents = (value: Decimal) =>
  value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

function countKindOf(line: ProtocolLineInput): ProtocolCountKind {
  if (line.countedQty === null) return 'NOT_COUNTED';
  return line.entries[0]?.assumedZero ? 'ASSUMED_ZERO' : 'COUNTED';
}

function recountOf(line: ProtocolLineInput): ProtocolRecount {
  if (line.notBooked) return 'NOT_BOOKED';
  if (line.recountMissing) return 'MISSING';
  return line.entries.length > 1 ? 'DONE' : 'NONE';
}

function valueOf(quantity: Decimal | null, value: ProtocolValue | null) {
  return quantity && value ? cents(quantity.mul(value.unitValue)) : null;
}

const text = (value: Decimal | null | undefined) => value?.toString() ?? null;

function valueFields(line: ProtocolLineInput) {
  const money = (quantity: Decimal | null) =>
    valueOf(quantity, line.value)?.toFixed(2) ?? null;
  return {
    unitValue: text(line.value?.unitValue),
    valueSource: line.value?.valueSource ?? null,
    stockValue: money(line.countedQty),
    differenceValue: money(line.difference),
  };
}

function countFields(line: ProtocolLineInput) {
  const latest = line.entries[0];
  const countKind = countKindOf(line);
  // Nobody counted an assumed 0: the person who completed the count is not its counter.
  const counter = countKind === 'COUNTED' ? latest?.countedByName : null;
  return {
    countKind,
    recount: recountOf(line),
    countedByName: counter ?? null,
    countedAt: latest?.countedAt.toISOString() ?? null,
  };
}

function protocolLine(line: ProtocolLineInput): ProtocolLine {
  return {
    lineId: line.lineId,
    locationCode: line.locationCode,
    sku: line.sku,
    itemName: line.itemName,
    unit: line.unit,
    expectedQty: text(line.expectedQty),
    countedQty: text(line.countedQty),
    difference: text(line.difference),
    ...valueFields(line),
    ...countFields(line),
  };
}

/** Sums of the rounded line values, so the printed lines add up to the printed totals. */
function totalsOf(lines: readonly ProtocolLine[]): ProtocolTotals {
  const sum = (values: (string | null)[]) =>
    values.reduce(
      (total, value) => (value === null ? total : total.add(value)),
      new Decimal(0),
    );
  const differences = lines.map((line) => line.differenceValue);
  const surplus = sum(differences.filter((value) => Number(value) > 0));
  const shortage = sum(differences.filter((value) => Number(value) < 0));
  return {
    stockValue: sum(lines.map((line) => line.stockValue)).toFixed(2),
    surplusValue: surplus.toFixed(2),
    shortageValue: shortage.toFixed(2),
    balanceValue: surplus.add(shortage).toFixed(2),
  };
}

function withoutValues(line: ProtocolLine): ProtocolLine {
  return {
    ...line,
    unitValue: null,
    valueSource: null,
    stockValue: null,
    differenceValue: null,
  };
}

/**
 * Lines and totals of the protocol. Without the right to purchase prices no value leaves the server.
 * A count posted before values were kept has no total: only its booked differences are known.
 */
export function buildProtocolLines(
  inputs: readonly ProtocolLineInput[],
  options: { valuesVisible: boolean; valuation: ProtocolValuation },
) {
  const lines = inputs.map(protocolLine);
  const counts = {
    unvaluedCount: lines.filter(
      (line) => line.countKind !== 'NOT_COUNTED' && line.unitValue === null,
    ).length,
    uncountedCount: lines.filter((line) => line.countKind === 'NOT_COUNTED')
      .length,
    assumedZeroCount: lines.filter((line) => line.countKind === 'ASSUMED_ZERO')
      .length,
    recountMissingCount: lines.filter((line) => line.recount === 'MISSING')
      .length,
    notBookedCount: lines.filter((line) => line.recount === 'NOT_BOOKED')
      .length,
  };
  if (!options.valuesVisible) {
    return {
      lines: lines.map(withoutValues),
      totals: null,
      ...counts,
      unvaluedCount: 0,
    };
  }
  const totals = totalsOf(lines);
  return {
    lines:
      options.valuation === 'NOT_RECORDED'
        ? lines.map((line) => ({ ...line, stockValue: null }))
        : lines,
    totals:
      options.valuation === 'NOT_RECORDED'
        ? { ...totals, stockValue: null }
        : totals,
    ...counts,
  };
}
