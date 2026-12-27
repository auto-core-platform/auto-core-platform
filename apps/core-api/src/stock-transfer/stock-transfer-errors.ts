import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { assertStockQuantityValid } from '../inventory/stock-quantity-unit.js';
import type { Prisma } from '@prisma/client';

/** AUT-1674: every 422 of approve/ship/receive/return carries a public code; params never hold ids except `lineId`. */
export const STOCK_TRANSFER_ERROR_CODES = [
  'STOCK_TRANSFER_INSUFFICIENT_STOCK',
  'STOCK_TRANSFER_DEST_BIN_FROZEN',
  'STOCK_TRANSFER_RECEIVE_EXCEEDS_OUTSTANDING',
  'STOCK_TRANSFER_RETURN_EXCEEDS_UNRECEIVED',
  'STOCK_TRANSFER_ACCEPT_EXCEEDS_RETURNING',
  'STOCK_TRANSFER_ACCEPT_BIN_REQUIRED',
  'STOCK_TRANSFER_DAMAGED_MUST_BLOCK',
  'STOCK_TRANSFER_SOURCE_BIN_INVALID',
  'STOCK_TRANSFER_SOURCE_BIN_FROZEN',
  'STOCK_TRANSFER_BIN_WRONG_SITE',
  'STOCK_TRANSFER_DEST_BIN_INVALID',
  'STOCK_TRANSFER_LINE_NOT_IN_TRANSFER',
  'STOCK_TRANSFER_NOTHING_SHIPPED',
  'STOCK_TRANSFER_CLARIFICATION_EXCEEDS_MISSING',
  'STOCK_TRANSFER_LOSS_VALUE_MISSING',
  'STOCK_TRANSFER_APPROVED_QTY_INVALID',
  'STOCK_TRANSFER_SHIP_NO_APPROVED_LINES',
  'STOCK_TRANSFER_SHIP_LINE_MISSING',
  'STOCK_TRANSFER_SHIP_NO_SOURCE_ALLOWED',
  'STOCK_TRANSFER_SHIP_SOURCE_REQUIRED',
  'STOCK_TRANSFER_SOURCE_SPLIT_MISMATCH',
  'STOCK_TRANSFER_DUPLICATE_LINE',
  'STOCK_TRANSFER_SITE_INACTIVE',
  'STOCK_TRANSFER_CROSS_LEGAL_ENTITY',
  'STOCK_TRANSFER_NO_TRANSIT_LOCATION',
  'STOCK_TRANSFER_REJECT_REASON_REQUIRED',
  'STOCK_TRANSFER_SHIP_QTY_INVALID',
  'STOCK_TRANSFER_SHIP_NOTHING_SELECTED',
  'STOCK_TRANSFER_RESERVED_ELSEWHERE',
] as const;

export type StockTransferErrorCode =
  (typeof STOCK_TRANSFER_ERROR_CODES)[number];

export function transferError(
  code: StockTransferErrorCode,
  message: string,
  params: Record<string, string> = {},
): UnprocessableEntityException {
  return new UnprocessableEntityException({ code, message, ...params });
}

/** 409: somebody else was faster (approval, edit, cancel …); the caller has to reload. */
export function transferChanged(message: string): ConflictException {
  return new ConflictException({ code: 'STOCK_TRANSFER_CHANGED', message });
}

/** 409: only a request that is still REQUESTED can be edited. */
export function transferNotEditable(message: string): ConflictException {
  return new ConflictException({
    code: 'STOCK_TRANSFER_NOT_EDITABLE',
    message,
  });
}

/** Part number of a line, falling back to an empty string when the join is missing. */
export function lineSku(line: {
  catalog_item?: { sku: string | null } | null;
}): string {
  return line.catalog_item?.sku ?? '';
}

/** Rejects a fractional quantity for a line whose part is counted in whole units. */
export function assertLineQuantityWhole(
  line: { catalog_item?: { unit?: string | null } | null },
  quantity: number | Prisma.Decimal,
): void {
  assertStockQuantityValid({ unit: line.catalog_item?.unit, quantity });
}

export async function loadLocationCodes(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  ids: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) {
    return new Map();
  }
  const rows = await tx.storageLocation.findMany({
    where: { tenant_id: tenantId, site_id: siteId, id: { in: unique } },
    select: { id: true, code: true },
  });
  return new Map(rows.map((row) => [row.id, row.code]));
}
