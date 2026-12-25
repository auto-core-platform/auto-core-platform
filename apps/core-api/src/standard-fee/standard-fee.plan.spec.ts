import { describe, expect, it } from '@jest/globals';
import { CostBearer, Prisma, StandardFeeChargeBasis } from '@prisma/client';
import {
  planStandardFees,
  type PlanFee,
  type PlanLine,
} from './standard-fee.plan.js';
import { feeAtSite } from './standard-fee.types.js';

const dec = (value: number) => new Prisma.Decimal(value);

function line(overrides: Partial<PlanLine> = {}): PlanLine {
  return {
    id: 'oil',
    taskId: 'task-1',
    type: 'PART',
    quantity: dec(4.5),
    catalogItemId: 'oil-item',
    partRevenueGroupId: 7,
    laborOperationId: null,
    laborCategoryId: null,
    bearer: CostBearer.CUSTOMER,
    taskBearer: CostBearer.CUSTOMER,
    cancelled: false,
    standardFeeId: null,
    standardFeeAuto: false,
    ...overrides,
  };
}

const oilFee: PlanFee = {
  id: 'fee-oil',
  chargeBasis: StandardFeeChargeBasis.PER_UNIT,
  triggers: [{ kind: 'PART', refId: 'oil-item', label: 'Oil' }],
  available: true,
};

const feeLine = (quantity: number, overrides: Partial<PlanLine> = {}) =>
  line({
    id: 'fee-line',
    type: 'FEE',
    quantity: dec(quantity),
    catalogItemId: null,
    partRevenueGroupId: null,
    standardFeeId: 'fee-oil',
    standardFeeAuto: true,
    ...overrides,
  });

function plan(
  lines: PlanLine[],
  fees: PlanFee[] = [oilFee],
  dismissed: string[] = [],
  billed: string[] = [],
) {
  return planStandardFees({
    fees,
    lines,
    dismissedFeeIds: new Set(dismissed),
    billedLineIds: new Set(billed),
  });
}

describe('planStandardFees', () => {
  it('adds one fee per litre of the triggering part', () => {
    const { add } = plan([line()]);
    expect(add).toHaveLength(1);
    expect(add[0].quantity.toString()).toBe('4.5');
    expect(add[0].quantity.mul('0.80').toFixed(2)).toBe('3.60');
  });

  it('follows the trigger: four tyres give 4, two give 2', () => {
    const tyres = { ...oilFee, chargeBasis: StandardFeeChargeBasis.PER_PIECE };
    expect(
      plan([line({ quantity: dec(4) })], [tyres]).add[0].quantity.toNumber(),
    ).toBe(4);
    const { resize, add } = plan(
      [line({ quantity: dec(2) }), feeLine(4)],
      [tyres],
    );
    expect(add).toHaveLength(0);
    expect(resize.map((r) => r.quantity.toNumber())).toEqual([2]);
  });

  it('gives one line for the same trigger twice, with the summed quantity', () => {
    const { add } = plan([line(), line({ id: 'oil-2', quantity: dec(1) })]);
    expect(add).toHaveLength(1);
    expect(add[0].quantity.toNumber()).toBe(5.5);
    expect(
      plan([line(), line({ id: 'oil-2' }), feeLine(9)]).add,
    ).toHaveLength(0);
  });

  it('charges a per-order fee once, for a labor operation or category', () => {
    const battery: PlanFee = {
      ...oilFee,
      chargeBasis: StandardFeeChargeBasis.PER_ORDER,
      triggers: [
        { kind: 'LABOR_OPERATION', refId: 'op-1', label: 'Battery' },
        { kind: 'LABOR_CATEGORY', refId: 'cat-1', label: 'Electrics' },
      ],
    };
    for (const trigger of [
      { laborOperationId: 'op-1' },
      { laborCategoryId: 'cat-1' },
    ]) {
      const { add } = plan(
        [line({ type: 'LABOR', quantity: dec(1.2), ...trigger })],
        [battery],
      );
      expect(add[0].quantity.toNumber()).toBe(1);
    }
  });

  it('matches the revenue group of a part', () => {
    const group: PlanFee = {
      ...oilFee,
      triggers: [{ kind: 'PART_REVENUE_GROUP', refId: '7', label: 'Oils' }],
    };
    expect(plan([line()], [group]).add).toHaveLength(1);
    expect(plan([line({ partRevenueGroupId: 8 })], [group]).add).toHaveLength(0);
  });

  it.each([CostBearer.WARRANTY, CostBearer.INTERNAL])(
    'adds no fee for %s lines and drops the automatic one',
    (bearer) => {
      expect(plan([line({ bearer })]).add).toHaveLength(0);
      expect(plan([line({ bearer }), feeLine(4.5)]).remove).toEqual([
        { lineId: 'fee-line', taskId: 'task-1' },
      ]);
    },
  );

  it('does not bring back a removed fee', () => {
    expect(plan([line()], [oilFee], ['fee-oil']).add).toHaveLength(0);
  });

  it('removes the untouched automatic fee with its trigger, keeps a touched one', () => {
    expect(plan([feeLine(4.5)]).remove).toHaveLength(1);
    expect(
      plan([feeLine(4.5, { standardFeeAuto: false })]).remove,
    ).toHaveLength(0);
  });

  it('leaves the quantity of a touched or billed fee alone', () => {
    const touched = feeLine(1, { standardFeeAuto: false });
    expect(plan([line(), touched]).resize).toHaveLength(0);
    expect(
      plan([line(), feeLine(1)], [oilFee], [], ['fee-line']).resize,
    ).toHaveLength(0);
  });

  it('does not add a hidden fee or one switched off at the site', () => {
    const off = { ...oilFee, available: false };
    expect(plan([line()], [off]).add).toHaveLength(0);
    // A line already on the order still follows its trigger.
    expect(plan([line(), feeLine(1)], [off]).resize).toHaveLength(1);
  });
});

describe('feeAtSite', () => {
  const fee = {
    net_price: dec(1),
    is_active: true,
    site_settings: [
      { siteId: 'own', netPrice: 2.5, disabled: false },
      { siteId: 'off', netPrice: null, disabled: true },
    ],
  };

  it('uses the own price of the site and respects switching it off', () => {
    expect(feeAtSite(fee, 'own').netPrice.toNumber()).toBe(2.5);
    expect(feeAtSite(fee, 'other').netPrice.toNumber()).toBe(1);
    expect(feeAtSite(fee, 'off').available).toBe(false);
    expect(feeAtSite({ ...fee, is_active: false }, 'other').available).toBe(
      false,
    );
  });
});
