import { Prisma } from '@prisma/client';
import { ShipRemainder } from './dto/stock-transfer.dto.js';
import {
  assertLineQuantityWhole,
  lineSku,
  transferError,
} from './stock-transfer-errors.js';

import Decimal = Prisma.Decimal;

type ShipLine = {
  id: string;
  approved_qty: Decimal;
  catalog_item?: { sku: string | null; unit?: string | null } | null;
};

export interface ShipQuantity {
  quantity: Decimal;
  /** Approved but not shipped now. */
  rest: Decimal;
  remainder: ShipRemainder;
}

/**
 * How much of every line ships now. A line the request does not name keeps its approved quantity, so the
 * source-bin resolution still reports it as missing.
 */
export function resolveShipQuantities(
  lines: ShipLine[],
  requested: ReadonlyArray<{
    id: string;
    quantity?: number;
    remainder?: ShipRemainder;
  }>,
): Map<string, ShipQuantity> {
  const requestedById = new Map(requested.map((line) => [line.id, line]));
  const result = new Map<string, ShipQuantity>();
  for (const line of lines) {
    const request = requestedById.get(line.id);
    const quantity =
      request?.quantity === undefined
        ? line.approved_qty
        : new Decimal(request.quantity);
    assertLineQuantityWhole(line, quantity);
    if (quantity.gt(line.approved_qty)) {
      throw transferError(
        'STOCK_TRANSFER_SHIP_QTY_INVALID',
        'The ship quantity must be between 0 and the approved quantity.',
        {
          lineId: line.id,
          sku: lineSku(line),
          approved: line.approved_qty.toString(),
        },
      );
    }
    result.set(line.id, {
      quantity,
      rest: line.approved_qty.minus(quantity),
      remainder: request?.remainder ?? ShipRemainder.LATER,
    });
  }
  const quantities = [...result.values()];
  if (
    quantities.some((entry) => entry.rest.gt(0)) &&
    quantities.every((entry) => entry.quantity.eq(0))
  ) {
    throw transferError(
      'STOCK_TRANSFER_SHIP_NOTHING_SELECTED',
      'Ship at least one position.',
    );
  }
  return result;
}
