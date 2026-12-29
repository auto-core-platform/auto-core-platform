import { Prisma, TransactionType } from '@prisma/client';
import { claimReceiptKey } from '../purchase/purchase-receipt-idempotency.helpers.js';
import type { PickWorkshopPartsDto } from './dto/pick-workshop-parts.dto.js';
import type { MovedLineResult } from './workshop-pick-allocation.helpers.js';

export const PICK_PARTS_IDEMPOTENCY_SCOPE = 'workshop-orders.pick-parts';

export interface PickResult {
  id: string;
  stagingLocationId: string;
  transferGroupId: string;
  movedLines: MovedLineResult[];
}

export interface PickRequestKey {
  tenantId: string;
  siteId: string;
  orderId: string;
  key: string;
  dto: PickWorkshopPartsDto;
}

/**
 * Claims the device's key inside the pick's own transaction (AUT-4085), so key and booking commit or roll back
 * together and a parallel request with the same key waits for the first one. Returns null for a fresh key, else
 * the first booking's answer, rebuilt from the ledger: the caller must not book again.
 */
export async function claimPickKey(
  tx: Prisma.TransactionClient,
  request: PickRequestKey,
): Promise<PickResult | null> {
  const { tenantId, siteId, orderId, key, dto } = request;
  const fresh = await claimReceiptKey(
    tx,
    tenantId,
    orderId,
    { key, content: { siteId, dto } },
    PICK_PARTS_IDEMPOTENCY_SCOPE,
  );
  if (fresh) return null;
  const stored = await tx.httpIdempotencyKey.findFirst({
    where: storedKeyWhere(tenantId, key),
    select: { resource_id: true },
  });
  const transferGroupId = stored!.resource_id!;
  return {
    id: orderId,
    stagingLocationId: dto.destinationLocationId,
    transferGroupId,
    movedLines: await loadMovedLines(tx, tenantId, siteId, transferGroupId),
  };
}

/** Points the claimed key at the ledger entries of its booking. */
export async function rememberPickKey(
  tx: Prisma.TransactionClient,
  tenantId: string,
  key: string,
  transferGroupId: string,
): Promise<void> {
  await tx.httpIdempotencyKey.updateMany({
    where: storedKeyWhere(tenantId, key),
    data: { resource_id: transferGroupId },
  });
}

function storedKeyWhere(tenantId: string, key: string) {
  return {
    tenant_id: tenantId,
    scope: PICK_PARTS_IDEMPOTENCY_SCOPE,
    key: key.trim(),
  };
}

/** The reverse of `buildLedgerTransactions` and `buildMovedLines`: reference ids are `group:line:position`. */
async function loadMovedLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  transferGroupId: string,
): Promise<MovedLineResult[]> {
  const rows = await tx.inventoryTransaction.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      type: TransactionType.TRANSFER_OUT,
      reference_id: { startsWith: `${transferGroupId}:` },
    },
    select: { reference_id: true, location_id: true, quantity: true },
  });
  const entries = rows
    .map((row) => {
      const referenceId = row.reference_id!;
      const [, lineId, position] = referenceId.split(':');
      return { row, referenceId, lineId, position: Number(position) };
    })
    .sort((a, b) => a.position - b.position);

  const lines = new Map<string, MovedLineResult>();
  for (const { row, referenceId, lineId } of entries) {
    const line = lines.get(lineId) ?? {
      workshopTaskLineItemId: lineId,
      movedQuantity: 0,
      allocations: [],
    };
    const quantity = row.quantity.negated();
    line.movedQuantity = quantity.add(line.movedQuantity).toNumber();
    line.allocations.push({
      sourceLocationId: row.location_id,
      quantity: quantity.toNumber(),
      referenceId,
    });
    lines.set(lineId, line);
  }
  return [...lines.values()];
}
