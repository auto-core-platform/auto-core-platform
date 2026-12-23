import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { WriteInventoryCountEntryDto } from './dto/inventory-count.dto.js';
import type { CountAccess } from './inventory-count-transitions.js';

/** AUT-3167: a device resends queued entries until it gets an answer; the client id keeps it one entry. */
const SCOPE = 'inventory-count-entry';
/** A device may stay without network for days before it resends. */
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** A device clock this far ahead still counts as "now" for a queued entry. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

type EntryRequest = {
  lineId: string;
  dto: WriteInventoryCountEntryDto;
};

function requestHash({ lineId, dto }: EntryRequest): string {
  // countedAt is left out: the first send has none, the resend of the same entry carries one.
  return createHash('sha256').update(`${lineId}|${dto.quantity}`).digest('hex');
}

/** True when this client entry was already written, so the caller only returns the current count. */
export async function isReplayedEntry(
  tx: Prisma.TransactionClient,
  access: CountAccess,
  request: EntryRequest,
): Promise<boolean> {
  const key = request.dto.clientEntryId;
  if (!key) return false;
  const stored = await tx.httpIdempotencyKey.findFirst({
    where: { tenant_id: access.tenantId, scope: SCOPE, key },
    select: { request_hash: true },
  });
  if (!stored) return false;
  if (stored.request_hash !== requestHash(request)) {
    throw new ConflictException(
      'This clientEntryId was already used for a different entry.',
    );
  }
  return true;
}

/** Claims the client id in the entry's transaction; a concurrent duplicate fails with P2002 and rolls back. */
export async function claimEntry(
  tx: Prisma.TransactionClient,
  access: CountAccess,
  request: EntryRequest,
): Promise<void> {
  const key = request.dto.clientEntryId;
  if (!key) return;
  await tx.httpIdempotencyKey.create({
    data: {
      tenant_id: access.tenantId,
      scope: SCOPE,
      key,
      request_hash: requestHash(request),
      resource_id: request.lineId,
      expires_at: new Date(Date.now() + TTL_MS),
    },
  });
}

export function isConcurrentReplay(
  error: unknown,
  dto: WriteInventoryCountEntryDto,
): boolean {
  return (
    Boolean(dto.clientEntryId) &&
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/** Keeps a queued entry of a device with a slightly fast clock from being rejected as "in the future". */
export function clampQueuedCountedAt(
  dto: WriteInventoryCountEntryDto,
  now: Date = new Date(),
): string | undefined {
  if (!dto.clientEntryId || !dto.countedAt) return dto.countedAt;
  const ahead = Date.parse(dto.countedAt) - now.getTime();
  return ahead > 0 && ahead <= CLOCK_SKEW_MS
    ? now.toISOString()
    : dto.countedAt;
}

/**
 * A queued entry may arrive days after it was counted. It must not replace a later count or answer a recount that
 * was requested after it. While `recount_requested` is set, the line's `updatedAt` is the time of that request.
 */
export async function assertQueuedEntryIsCurrent(
  tx: Prisma.TransactionClient,
  access: CountAccess,
  line: { id: string; recount_requested: boolean; updatedAt: Date },
  entry: { queued?: boolean; countedAt?: Date },
): Promise<void> {
  const { queued, countedAt } = entry;
  if (!queued || !countedAt) return;
  const newer =
    (line.recount_requested && line.updatedAt > countedAt) ||
    (await tx.inventoryCountEntry.findFirst({
      where: {
        tenant_id: access.tenantId,
        line_id: line.id,
        counted_at: { gt: countedAt },
      },
      select: { id: true },
    }));
  if (newer) {
    throw new ConflictException({
      code: 'INVENTORY_COUNT_ENTRY_OUTDATED',
      message: 'A newer count or recount request exists for this line.',
    });
  }
}
