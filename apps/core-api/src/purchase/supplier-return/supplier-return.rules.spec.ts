import { describe, expect, it } from 'vitest';
import { Prisma, SupplierReturnStatus } from '@prisma/client';
import {
  creditFor,
  deadlineState,
  heldQuantity,
  openShippedQuantity,
  returnDeadline,
  ruleFor,
  shipQuantity,
  statusAfterChange,
  type LineAmounts,
  type ReturnRuleRow,
} from './supplier-return.rules.js';

const d = (value: number) => new Prisma.Decimal(value);

const line = (overrides: Partial<LineAmounts> = {}): LineAmounts => ({
  quantity: d(5),
  approved_quantity: null,
  unit_cost: d(80),
  deduction_percent: d(5),
  shipped_quantity: d(0),
  restocked_quantity: d(0),
  scrapped_quantity: d(0),
  refused_quantity: d(0),
  closed_reason: null,
  credits: [],
  ...overrides,
});

const rule = (brand: number | null, days: number | null): ReturnRuleRow => ({
  brand_id: brand,
  return_days: days,
  deduction_percent: d(0),
});

describe('supplier return rules (AUT-3298)', () => {
  it('ships only the approved part', () => {
    expect(shipQuantity(line({ approved_quantity: d(3) })).toNumber()).toBe(3);
  });

  it('expects the price less the usual deduction, and nothing without a price', () => {
    expect(creditFor(line(), d(5))?.toNumber()).toBe(380);
    expect(creditFor(line({ unit_cost: null }), d(5))).toBeNull();
  });

  it('closes once everything shipped is credited', () => {
    const shipped = line({
      shipped_quantity: d(5),
      credits: [{ quantity: d(5) }],
    });
    expect(statusAfterChange(SupplierReturnStatus.SENT, [shipped])).toBe(
      SupplierReturnStatus.CLOSED,
    );
    expect(statusAfterChange(SupplierReturnStatus.CANCELLED, [shipped])).toBe(
      SupplierReturnStatus.CANCELLED,
    );
  });

  it('prefers the rule of the brand and takes the shortest window', () => {
    const rules = [rule(null, 30), rule(7, 14)];
    expect(ruleFor(rules, 7)?.return_days).toBe(14);
    expect(ruleFor(rules, 8)?.return_days).toBe(30);
    const day = '2026-01-01';
    const lines = [7, 8].map((brandId) => ({ brandId, receivedDay: day }));
    expect(returnDeadline(rules, lines)?.toISOString().slice(0, 10)).toBe(
      '2026-01-15',
    );
    expect(returnDeadline([], lines)).toBeNull();
  });

  it('counts each line from its own receipt, and sets nothing without one', () => {
    const rules = [rule(null, 30)];
    const older = { brandId: null, receivedDay: '2025-11-01' };
    const newer = { brandId: null, receivedDay: '2026-01-01' };
    const unknown = { brandId: null, receivedDay: null };
    expect(
      returnDeadline(rules, [newer, older, unknown])
        ?.toISOString()
        .slice(0, 10),
    ).toBe('2025-12-01');
    expect(returnDeadline(rules, [unknown])).toBeNull();
  });

  it('keeps a line open while units are still here, also after its shipped part was closed', () => {
    const closed = line({
      shipped_quantity: d(3),
      closed_reason: 'Replacement',
    });
    expect(openShippedQuantity(closed).toNumber()).toBe(0);
    expect(heldQuantity(closed).toNumber()).toBe(2);
    expect(statusAfterChange(SupplierReturnStatus.SENT, [closed])).toBe(
      SupplierReturnStatus.SENT,
    );
    expect(
      statusAfterChange(SupplierReturnStatus.SENT, [
        { ...closed, scrapped_quantity: d(2) },
      ]),
    ).toBe(SupplierReturnStatus.CLOSED);
  });

  it('warns five days before the window closes, only while open', () => {
    const deadline = new Date('2026-01-15T00:00:00.000Z');
    const open = SupplierReturnStatus.OPEN;
    expect(deadlineState(open, deadline, '2026-01-09')).toBe('OK');
    expect(deadlineState(open, deadline, '2026-01-10')).toBe('SOON');
    expect(deadlineState(open, deadline, '2026-01-16')).toBe('OVERDUE');
    expect(
      deadlineState(SupplierReturnStatus.SENT, deadline, '2026-01-16'),
    ).toBe('NONE');
  });
});
