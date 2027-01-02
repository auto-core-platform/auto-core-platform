import { describe, expect, it } from 'vitest';
import { Prisma, TransactionType } from '@prisma/client';
import {
  applyValuationStep,
  computeExtendedValue,
  type ValuationState,
} from './inventory-valuation.math.js';

import Decimal = Prisma.Decimal;

const emptyState = (): ValuationState => ({
  averageUnitCost: null,
  valuedQuantity: new Decimal(0),
});

describe('inventory-valuation.math', () => {
  it('initializes average and valued quantity on first valued receipt', () => {
    const result = applyValuationStep(emptyState(), {
      type: TransactionType.PURCHASE_RECEIPT,
      quantity: 10,
      costBasis: '12.34567',
    });

    expect(result.state.averageUnitCost?.toFixed(4)).toBe('12.3457');
    expect(result.state.valuedQuantity.toFixed(3)).toBe('10.000');
    expect(result.stampedCostBasis?.toFixed(4)).toBe('12.3457');
    expect(result.isUnvaluedGap).toBe(false);
  });

  it('mixes subsequent inbound receipts using 4-decimal moving average', () => {
    const step1 = applyValuationStep(emptyState(), {
      type: TransactionType.PURCHASE_RECEIPT,
      quantity: 2,
      costBasis: 10,
    });
    const step2 = applyValuationStep(step1.state, {
      type: TransactionType.PURCHASE_RECEIPT,
      quantity: 1,
      costBasis: 15,
    });

    // (2 * 10 + 1 * 15) / 3 = 11.666666... -> 11.6667
    expect(step2.state.averageUnitCost?.toFixed(4)).toBe('11.6667');
    expect(step2.state.valuedQuantity.toFixed(3)).toBe('3.000');
  });

  it('removes a negative receipt at its own unit cost and moves the average', () => {
    const pool: ValuationState = {
      averageUnitCost: new Decimal('12.0000'),
      valuedQuantity: new Decimal('5.000'),
    };

    const reversal = applyValuationStep(pool, {
      type: TransactionType.PURCHASE_RECEIPT,
      quantity: -1,
      costBasis: 10,
    });

    expect(reversal.state.valuedQuantity.toFixed(3)).toBe('4.000');
    expect(reversal.state.averageUnitCost?.toFixed(4)).toBe('12.5000');
    expect(reversal.stampedCostBasis?.toFixed(4)).toBe('10.0000');
  });

  it('reduces valued quantity and stamps current average on outbound sale and workshop consumption', () => {
    const initial: ValuationState = {
      averageUnitCost: new Decimal('15.2500'),
      valuedQuantity: new Decimal('10.000'),
    };

    const sale = applyValuationStep(initial, {
      type: TransactionType.SALE_ISSUE,
      quantity: -3,
      costBasis: null,
    });
    expect(sale.state.averageUnitCost?.toFixed(4)).toBe('15.2500');
    expect(sale.state.valuedQuantity.toFixed(3)).toBe('7.000');
    expect(sale.stampedCostBasis?.toFixed(4)).toBe('15.2500');

    const workshop = applyValuationStep(sale.state, {
      type: TransactionType.WORKSHOP_CONSUMPTION,
      quantity: -2,
      costBasis: '99.00',
    });
    expect(workshop.state.averageUnitCost?.toFixed(4)).toBe('15.2500');
    expect(workshop.state.valuedQuantity.toFixed(3)).toBe('5.000');
    expect(workshop.stampedCostBasis?.toFixed(4)).toBe('15.2500');
  });

  it('keeps caller-supplied costBasis on outbound SALE_ISSUE and WORKSHOP_CONSUMPTION when average is null', () => {
    const workshop = applyValuationStep(emptyState(), {
      type: TransactionType.WORKSHOP_CONSUMPTION,
      quantity: -2,
      costBasis: '14.50',
    });
    expect(workshop.stampedCostBasis?.toFixed(2)).toBe('14.50');
    expect(workshop.isUnvaluedGap).toBe(false);

    const saleWithoutCost = applyValuationStep(emptyState(), {
      type: TransactionType.SALE_ISSUE,
      quantity: -1,
      costBasis: null,
    });
    expect(saleWithoutCost.stampedCostBasis).toBeNull();
    expect(saleWithoutCost.isUnvaluedGap).toBe(true);
  });

  it('freezes the last average at zero and restarts cleanly on the next valued receipt', () => {
    const initial: ValuationState = {
      averageUnitCost: new Decimal('15.0000'),
      valuedQuantity: new Decimal('5.000'),
    };

    // Outbound that crosses below zero clamps valued qty to 0 and freezes avg
    const drained = applyValuationStep(initial, {
      type: TransactionType.SALE_ISSUE,
      quantity: -8,
    });
    expect(drained.state.valuedQuantity.toFixed(3)).toBe('0.000');
    expect(drained.state.averageUnitCost?.toFixed(4)).toBe('15.0000');

    // Next receipt restarts average from the new receipt only
    const restarted = applyValuationStep(drained.state, {
      type: TransactionType.PURCHASE_RECEIPT,
      quantity: 4,
      costBasis: '22.5000',
    });
    expect(restarted.state.valuedQuantity.toFixed(3)).toBe('4.000');
    expect(restarted.state.averageUnitCost?.toFixed(4)).toBe('22.5000');
  });

  describe('counter return before billing (AUT-4534)', () => {
    const returnOne = (
      averageUnitCost: string,
      valuedQuantity: string,
      costBasis: string | null,
    ) =>
      applyValuationStep(
        {
          averageUnitCost: new Decimal(averageUnitCost),
          valuedQuantity: new Decimal(valuedQuantity),
        },
        { type: TransactionType.SALE_ISSUE, quantity: 1, costBasis },
      );

    it('mixes the part back in at its original cost, not at the average', () => {
      const result = returnOne('6.0000', '9.000', '4.5000');

      // (9 * 6 + 1 * 4.50) / 10 = 5.85
      expect(result.state.averageUnitCost?.toFixed(4)).toBe('5.8500');
      expect(result.state.valuedQuantity.toFixed(3)).toBe('10.000');
      expect(result.stampedCostBasis?.toFixed(4)).toBe('4.5000');
      expect(result.isUnvaluedGap).toBe(false);
    });

    it('restarts an empty pool at the original cost', () => {
      const result = returnOne('6.0000', '0.000', '4.5000');

      expect(result.state.averageUnitCost?.toFixed(4)).toBe('4.5000');
      expect(result.state.valuedQuantity.toFixed(3)).toBe('1.000');
    });

    it('leaves the pool alone and reports a gap when the cost is unknown', () => {
      const result = returnOne('6.0000', '9.000', null);

      expect(result.state.averageUnitCost?.toFixed(4)).toBe('6.0000');
      expect(result.state.valuedQuantity.toFixed(3)).toBe('9.000');
      expect(result.stampedCostBasis).toBeNull();
      expect(result.isUnvaluedGap).toBe(true);
    });
  });

  it('leaves average and valued quantity unchanged for transfers', () => {
    const initial: ValuationState = {
      averageUnitCost: new Decimal('14.5000'),
      valuedQuantity: new Decimal('12.000'),
    };

    const transferOut = applyValuationStep(initial, {
      type: TransactionType.TRANSFER_OUT,
      quantity: -5,
      costBasis: '14.5000',
    });
    const transferIn = applyValuationStep(transferOut.state, {
      type: TransactionType.TRANSFER_IN,
      quantity: 5,
      costBasis: '14.5000',
    });

    expect(transferIn.state.averageUnitCost?.toFixed(4)).toBe('14.5000');
    expect(transferIn.state.valuedQuantity.toFixed(3)).toBe('12.000');
  });

  it('tolerates unvalued inbound adjustments without inventing a cost', () => {
    const result = applyValuationStep(emptyState(), {
      type: TransactionType.ADJUSTMENT,
      quantity: 5,
      costBasis: null,
    });

    expect(result.state.averageUnitCost).toBeNull();
    expect(result.state.valuedQuantity.toFixed(3)).toBe('0.000');
    expect(result.stampedCostBasis).toBeNull();
    expect(result.isUnvaluedGap).toBe(true);
  });

  it('rounds extended value (quantity * unit cost) to 2 decimals HALF_UP', () => {
    expect(computeExtendedValue('3', '11.6667').toFixed(2)).toBe('35.00');
    expect(computeExtendedValue('2', '10.1255').toFixed(2)).toBe('20.25');
    expect(computeExtendedValue('1', '10.1250').toFixed(2)).toBe('10.13');
  });

  it('recomputes moving average on negative adjustment with differing unit cost and restores on reversal', () => {
    const initial: ValuationState = {
      averageUnitCost: new Decimal('4.0000'),
      valuedQuantity: new Decimal('10.000'),
    };

    // -2 manual override at €10 on 10 units @ €4 -> 8 units @ €2.50 (Lagerwert falls by €20)
    const negativeOverride = applyValuationStep(initial, {
      type: TransactionType.ADJUSTMENT,
      quantity: -2,
      costBasis: '10.0000',
    });
    expect(negativeOverride.state.valuedQuantity.toFixed(3)).toBe('8.000');
    expect(negativeOverride.state.averageUnitCost?.toFixed(4)).toBe('2.5000');

    // Immediate reversal (+2 @ €10) restores 10 units @ €4
    const reversed = applyValuationStep(negativeOverride.state, {
      type: TransactionType.ADJUSTMENT,
      quantity: 2,
      costBasis: '10.0000',
      isReversal: true,
    });
    expect(reversed.state.valuedQuantity.toFixed(3)).toBe('10.000');
    expect(reversed.state.averageUnitCost?.toFixed(4)).toBe('4.0000');
  });

  it('restores moving average when reversing a positive override adjustment', () => {
    const initial: ValuationState = {
      averageUnitCost: new Decimal('4.0000'),
      valuedQuantity: new Decimal('10.000'),
    };

    // +2 override at €10 on 10 units @ €4 -> 12 units @ €5
    const positiveOverride = applyValuationStep(initial, {
      type: TransactionType.ADJUSTMENT,
      quantity: 2,
      costBasis: '10.0000',
    });
    expect(positiveOverride.state.valuedQuantity.toFixed(3)).toBe('12.000');
    expect(positiveOverride.state.averageUnitCost?.toFixed(4)).toBe('5.0000');

    // Reversal (-2 @ €10) restores 10 units @ €4
    const reversed = applyValuationStep(positiveOverride.state, {
      type: TransactionType.ADJUSTMENT,
      quantity: -2,
      costBasis: '10.0000',
      isReversal: true,
    });
    expect(reversed.state.valuedQuantity.toFixed(3)).toBe('10.000');
    expect(reversed.state.averageUnitCost?.toFixed(4)).toBe('4.0000');
  });

  // AUT-1050: unwinding an unvalued +1 that shrank or restarted the pool (valued qty 4 instead of 5 after the new row) fails here.
  it('leaves the pool untouched for the outbound Gegenbuchung of an unvalued inbound correction', () => {
    const initial: ValuationState = {
      averageUnitCost: new Decimal('4.5000'),
      valuedQuantity: new Decimal('4.000'),
    };

    const result = applyValuationStep(initial, {
      type: TransactionType.ADJUSTMENT,
      quantity: -1,
      costBasis: null,
      isReversal: true,
      revaluationGegenbuchung: true,
    });

    expect(result.state).toEqual(initial);
    expect(result.stampedCostBasis).toBeNull();
    expect(result.isUnvaluedGap).toBe(false);
  });

  // AUT-1050 review 99b11878: the unvalued -3 already left the pool; a Gegenbuchung that does not put it back makes the new valued row count it twice.
  it.each([
    { label: 'a filled pool', valued: '7.000', expected: '10.000' },
    {
      label: 'a pool the outbound drained to 0',
      valued: '0.000',
      expected: '3.000',
    },
  ])(
    'puts back the quantity of an unvalued outbound at the current average for $label',
    ({ valued, expected }) => {
      const result = applyValuationStep(
        {
          averageUnitCost: new Decimal('4.0000'),
          valuedQuantity: new Decimal(valued),
        },
        {
          type: TransactionType.ADJUSTMENT,
          quantity: 3,
          costBasis: null,
          isReversal: true,
          revaluationGegenbuchung: true,
        },
      );

      expect(result.state.valuedQuantity.toFixed(3)).toBe(expected);
      expect(result.state.averageUnitCost?.toFixed(4)).toBe('4.0000');
      expect(result.stampedCostBasis).toBeNull();
      expect(result.isUnvaluedGap).toBe(false);
    },
  );

  // AUT-1050: with no average the unvalued outbound removed nothing, so there is nothing to put back.
  it('puts nothing back when the pool never had an average', () => {
    const empty = emptyState();
    const result = applyValuationStep(empty, {
      type: TransactionType.ADJUSTMENT,
      quantity: 3,
      costBasis: null,
      isReversal: true,
      revaluationGegenbuchung: true,
    });

    expect(result.state).toEqual(empty);
    expect(result.isUnvaluedGap).toBe(false);
  });
});

describe('applyValuationStep counter-booking of a manual receipt (AUT-3127)', () => {
  const reverse = (
    averageUnitCost: string,
    valuedQuantity: string,
    costBasis: string | null,
  ) =>
    applyValuationStep(
      {
        averageUnitCost: new Prisma.Decimal(averageUnitCost),
        valuedQuantity: new Prisma.Decimal(valuedQuantity),
      },
      {
        type: TransactionType.PURCHASE_RECEIPT,
        quantity: -1,
        costBasis,
        isReversal: true,
        receiptReversal: true,
      },
    ).state;

  it('restores the average from before the receipt', () => {
    const state = reverse('50005', '2', '100000');
    expect(state.valuedQuantity.toNumber()).toBe(1);
    expect(state.averageUnitCost?.toNumber()).toBe(10);
  });

  it('forgets the average when the pool empties', () => {
    expect(reverse('100000', '1', '100000').averageUnitCost).toBeNull();
  });

  it('leaves the pool alone for a receipt without a cost', () => {
    const state = reverse('10', '3', null);
    expect(state.valuedQuantity.toNumber()).toBe(3);
    expect(state.averageUnitCost?.toNumber()).toBe(10);
  });
});
