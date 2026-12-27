import { Prisma } from '@prisma/client';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import {
  applyRevaluation,
  type ValuationState,
} from './inventory-valuation.math.js';
import { lockValuationPools } from './inventory-valuation.service.js';

import Decimal = Prisma.Decimal;

const ZERO = new Decimal(0);
const money = (value: Decimal) =>
  value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** What a supplier bill changes for one article of one legal entity. */
export type RevaluationRequest = {
  legalEntityId: string;
  catalogItemId: string;
  /** Delivered units the bill pays for. */
  units: Decimal;
  /** The part of `total` that belongs to those units. */
  stockableTotal: Decimal;
  /** Everything the bill costs more (or less) than the goods were booked at. */
  total: Decimal;
};

export type RevaluationSplit = {
  quantity: Decimal;
  stockAmount: Decimal;
  priceDifference: Decimal;
};

/** The units still in stock take their share; the rest is a price difference (expense). */
export function splitRevaluation(
  pool: ValuationState,
  request: Pick<RevaluationRequest, 'units' | 'stockableTotal' | 'total'>,
): RevaluationSplit {
  const average = pool.averageUnitCost;
  const quantity =
    average === null ? ZERO : Decimal.min(request.units, pool.valuedQuantity);
  const share = quantity.gt(0)
    ? money(request.stockableTotal.mul(quantity).div(request.units))
    : ZERO;
  // The value of a pool cannot fall below zero.
  const floor = money((average ?? ZERO).mul(pool.valuedQuantity)).neg();
  const stockAmount = Decimal.max(share, floor);
  return {
    quantity,
    stockAmount,
    priceDifference: money(request.total).minus(stockAmount),
  };
}

/**
 * Takes back the stored amounts; what is no longer in stock goes to the price difference. `available` is the stock
 * that other rows of the same reversal have not taken yet.
 */
export function splitReversal(
  pool: ValuationState,
  booked: RevaluationSplit,
  available: Decimal = pool.valuedQuantity,
): RevaluationSplit {
  const average = pool.averageUnitCost;
  const quantity =
    average === null
      ? ZERO
      : Decimal.max(Decimal.min(booked.quantity, available), 0);
  const share = quantity.gt(0)
    ? money(booked.stockAmount.mul(quantity).div(booked.quantity))
    : ZERO;
  const floor = money((average ?? ZERO).mul(pool.valuedQuantity)).neg();
  const stockAmount = Decimal.max(share.neg(), floor);
  return {
    quantity,
    stockAmount,
    priceDifference: booked.stockAmount
      .plus(booked.priceDifference)
      .neg()
      .minus(stockAmount),
  };
}

type Booking = {
  legalEntityId: string;
  catalogItemId: string;
  reversesId?: string;
  split: (pool: ValuationState) => RevaluationSplit;
};

async function book(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  bookings: readonly Booking[],
): Promise<void> {
  if (bookings.length === 0) return;
  const pools = await lockValuationPools(tx, tenantId, bookings);
  const states = new Map(
    pools.map((row) => [
      row.id,
      {
        averageUnitCost: row.average_unit_cost,
        valuedQuantity: row.valued_quantity,
      } satisfies ValuationState,
    ]),
  );
  // One after the other: two bookings of one pool build on each other.
  await chunkedPromiseAll(
    [...bookings],
    async (booking) => {
      const pool = pools.find(
        (row) =>
          row.legal_entity_id === booking.legalEntityId &&
          row.catalog_item_id === booking.catalogItemId,
      )!;
      const state = states.get(pool.id)!;
      const split = booking.split(state);
      const next = applyRevaluation(state, split.stockAmount);
      states.set(pool.id, next);
      await tx.inventoryRevaluation.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: booking.legalEntityId,
          catalog_item_id: booking.catalogItemId,
          purchase_invoice_id: invoiceId,
          quantity: split.quantity,
          stock_amount: split.stockAmount,
          price_difference_amount: split.priceDifference,
          after_booking_seq: pool.last_booking_seq,
          reverses_id: booking.reversesId ?? null,
        },
      });
      await tx.inventoryValuation.updateMany({
        where: { id: pool.id, tenant_id: tenantId },
        data: { average_unit_cost: next.averageUnitCost, as_of: new Date() },
      });
    },
    1,
  );
}

/** Books the differences of a posted supplier bill on the valuation pools. */
export async function bookBillRevaluation(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  requests: readonly RevaluationRequest[],
): Promise<void> {
  await book(
    tx,
    tenantId,
    invoiceId,
    requests.map((request) => ({
      legalEntityId: request.legalEntityId,
      catalogItemId: request.catalogItemId,
      split: (pool) => splitRevaluation(pool, request),
    })),
  );
}

/** Cancel or counter-entry of the bill: undoes its bookings once. */
export async function reverseBillRevaluation(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
): Promise<void> {
  const rows = await tx.inventoryRevaluation.findMany({
    where: {
      tenant_id: tenantId,
      purchase_invoice_id: invoiceId,
      reverses_id: null,
      reversed_by: { none: {} },
    },
    // Newest first: what is left in stock came with the latest receipts.
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const taken = new Map<string, Decimal>();
  await book(
    tx,
    tenantId,
    invoiceId,
    rows.map((row) => ({
      legalEntityId: row.legal_entity_id,
      catalogItemId: row.catalog_item_id,
      reversesId: row.id,
      split: (pool) => {
        const key = `${row.legal_entity_id}:${row.catalog_item_id}`;
        const used = taken.get(key) ?? ZERO;
        const split = splitReversal(
          pool,
          {
            quantity: row.quantity,
            stockAmount: row.stock_amount,
            priceDifference: row.price_difference_amount,
          },
          pool.valuedQuantity.minus(used),
        );
        taken.set(key, used.plus(split.quantity));
        return split;
      },
    })),
  );
}
