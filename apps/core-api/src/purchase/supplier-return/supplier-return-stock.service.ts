import { Injectable } from '@nestjs/common';
import {
  LocationType,
  Prisma,
  StockAdjustmentReason,
  TransactionType,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { ensureBlockedLocation } from '../../inventory/blocked-location.js';
import { LedgerService } from '../../inventory/ledger.service.js';
import { returnInvalid } from './supplier-return.errors.js';

import Decimal = Prisma.Decimal;

type Tx = Prisma.TransactionClient;

const HELD_TYPES: ReadonlySet<LocationType> = new Set([
  LocationType.bin,
  LocationType.blocked,
]);

export interface StockScope {
  tenantId: string;
  siteId: string;
}

export interface HeldPiece {
  itemId: string;
  quantity: Decimal;
  unitCost: Decimal | null;
}

export interface FreeStockPiece {
  locationId: string;
  quantity: Decimal;
}

/** The ledger side of a return: goods wait in the blocked location until they leave or come back. */
@Injectable()
export class SupplierReturnStockService {
  constructor(private readonly ledger: LedgerService) {}

  /** Free (not reserved) stock of one part in storage bins of the site, to hold `quantity` of it. */
  async findFreeStock(
    tx: Tx,
    { tenantId, siteId }: StockScope,
    itemId: string,
    quantity: Decimal,
  ): Promise<FreeStockPiece[]> {
    const rows = await tx.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: itemId,
        location: { type: LocationType.bin, deletedAt: null },
      },
      select: {
        location_id: true,
        quantity_on_hand: true,
        quantity_reserved: true,
      },
      orderBy: { location_id: 'asc' },
    });
    const pieces: FreeStockPiece[] = [];
    let rest = quantity;
    for (const row of rows) {
      const free = row.quantity_on_hand.sub(row.quantity_reserved);
      if (rest.lte(0)) break;
      if (free.lte(0)) continue;
      const take = Decimal.min(free, rest);
      pieces.push({ locationId: row.location_id, quantity: take });
      rest = rest.sub(take);
    }
    return pieces;
  }

  /** Books goods that arrived damaged straight into the blocked location. */
  async receiveBlocked(
    tx: Tx,
    scope: StockScope,
    piece: HeldPiece,
    reference: string,
  ): Promise<void> {
    await this.bookReceipt(tx, scope, piece, piece.quantity, reference);
  }

  /** Moves stock from a bin into the blocked location: it is no longer available. */
  async hold(
    tx: Tx,
    scope: StockScope,
    piece: HeldPiece,
    fromLocationId: string,
  ): Promise<void> {
    const blocked = await this.blocked(tx, scope);
    await this.move(tx, piece, fromLocationId, blocked);
  }

  async release(
    tx: Tx,
    scope: StockScope,
    piece: HeldPiece,
    toLocationId: string | null,
  ): Promise<string> {
    const blocked = await this.blocked(tx, scope);
    const target = await this.binFor(tx, scope, toLocationId);
    await this.move(tx, piece, blocked, target);
    return target;
  }

  /** The goods leave the house: stock goes down at the price they came in with. */
  async ship(
    tx: Tx,
    scope: StockScope,
    piece: HeldPiece,
    reference: string,
  ): Promise<void> {
    await this.bookReceipt(tx, scope, piece, piece.quantity.neg(), reference);
  }

  /** A receipt into the blocked location; a negative quantity takes it out again at the same price. */
  private async bookReceipt(
    tx: Tx,
    scope: StockScope,
    piece: HeldPiece,
    quantity: Prisma.Decimal,
    reference: string,
  ): Promise<void> {
    const blocked = await this.blocked(tx, scope);
    await this.record(tx, [
      {
        itemId: piece.itemId,
        locationId: blocked,
        quantity,
        type: TransactionType.PURCHASE_RECEIPT,
        referenceId: reference,
        costBasis: piece.unitCost,
      },
    ]);
  }

  /** A refused shipment comes back into a bin. */
  async takeBack(
    tx: Tx,
    scope: StockScope,
    piece: HeldPiece,
    toLocationId: string | null,
    reference: string,
  ): Promise<string> {
    const target = await this.binFor(tx, scope, toLocationId);
    await this.record(tx, [
      {
        itemId: piece.itemId,
        locationId: target,
        quantity: piece.quantity,
        type: TransactionType.PURCHASE_RECEIPT,
        referenceId: reference,
        costBasis: piece.unitCost,
      },
    ]);
    return target;
  }

  async scrap(
    tx: Tx,
    scope: StockScope,
    piece: HeldPiece,
    reference: string,
    note: string,
  ): Promise<void> {
    const blocked = await this.blocked(tx, scope);
    await this.record(tx, [
      {
        itemId: piece.itemId,
        locationId: blocked,
        quantity: piece.quantity.neg(),
        type: TransactionType.ADJUSTMENT,
        reason: StockAdjustmentReason.BREAKAGE,
        referenceId: reference,
        costBasis: piece.unitCost,
        note,
      },
    ]);
  }

  private async blocked(tx: Tx, { tenantId, siteId }: StockScope) {
    return (await ensureBlockedLocation(tx, tenantId, siteId)).id;
  }

  /** The bin the goods came from, else any active bin of the site. */
  private async binFor(
    tx: Tx,
    { tenantId, siteId }: StockScope,
    preferred: string | null,
  ): Promise<string> {
    const usable = {
      type: LocationType.bin,
      is_active: true,
      deletedAt: null,
    };
    const bin =
      (preferred
        ? await tx.storageLocation.findFirst({
            where: {
              ...usable,
              id: preferred,
              tenant_id: tenantId,
              site_id: siteId,
            },
            select: { id: true },
          })
        : null) ??
      (await tx.storageLocation.findFirst({
        where: { ...usable, tenant_id: tenantId, site_id: siteId },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        select: { id: true },
      }));
    if (!bin) throw returnInvalid('SUPPLIER_RETURN_STOCK_SHORT');
    return bin.id;
  }

  private move(tx: Tx, piece: HeldPiece, from: string, to: string) {
    const movementGroupId = randomUUID();
    const base = {
      itemId: piece.itemId,
      referenceId: movementGroupId,
      movementGroupId,
      costBasis: piece.unitCost,
    };
    return this.record(tx, [
      {
        ...base,
        locationId: from,
        quantity: piece.quantity.neg(),
        type: TransactionType.TRANSFER_OUT,
      },
      {
        ...base,
        locationId: to,
        quantity: piece.quantity,
        type: TransactionType.TRANSFER_IN,
      },
    ]);
  }

  private async record(
    tx: Tx,
    entries: Parameters<LedgerService['recordTransactions']>[0],
  ): Promise<void> {
    await this.ledger.recordTransactions(entries, tx, {
      allowedLocationTypes: HELD_TYPES,
    });
  }
}
