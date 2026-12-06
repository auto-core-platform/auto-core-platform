import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';

/** Identical writes closer together than this are the normal pattern of scanning equal articles one by one. */
export const DUPLICATE_MIN_GAP_MS = 20_000;
/** Beyond this the earlier write is no longer a plausible resubmission after a timeout. */
export const DUPLICATE_MAX_GAP_MS = 10 * 60_000;

export type ScannerWriteInput = {
  installationRowId: string;
  userId: string;
  operation: string;
  catalogItemId: string;
  /** Signed: what the write adds to the target. */
  quantity: Prisma.Decimal;
  sourceLocationId?: string;
  targetLocationId?: string;
  purchaseOrderItemId?: string;
  putawayLineId?: string;
};

export type ScannerWriteOutcome = {
  flagged: boolean;
  /** "Gleiche Buchung vor X min erfolgreich. Doppelt erfasst?" for a line's `AdditionalInfo` and a container's `Notices`. */
  hint: string | null;
};

/**
 * Serialises scanner delta writes per target and records each as a `ScannerWrite` (ADR-0044 section 7). A write
 * that repeats the installation, user and fingerprint of one committed 20 s to 10 min earlier still posts: it is
 * only flagged. Nothing is rejected or reversed, and no request body is stored.
 */
@Injectable()
export class ScannerWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /**
   * Runs `write` inside one transaction that holds the target's advisory lock, then stores the `ScannerWrite`
   * row. A write waiting on the lock starts after the first commits and sees its totals.
   */
  async record(
    input: ScannerWriteInput,
    write: (
      tx: Prisma.TransactionClient,
    ) => Promise<{ movementGroupId: string | null }>,
  ): Promise<ScannerWriteOutcome> {
    const [outcome] = await this.recordAll([{ input, write }]);
    return outcome;
  }

  /**
   * Several writes in one transaction, all or nothing (`PutArticlesIntoStorages`): the locks of all targets are
   * taken in a fixed order first, then each write runs and is stored. One failing write rolls back every one.
   */
  async recordAll(
    entries: readonly {
      input: ScannerWriteInput;
      write: (
        tx: Prisma.TransactionClient,
      ) => Promise<{ movementGroupId: string | null }>;
    }[],
  ): Promise<ScannerWriteOutcome[]> {
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      const keys = new Set(entries.map((e) => lockKeyOf(tenantId, e.input)));
      for (const key of [...keys].sort()) {
        await lockTarget(tx, key);
      }
      const outcomes: ScannerWriteOutcome[] = [];
      for (const { input, write } of entries) {
        outcomes.push(await this.store(tx, tenantId, input, await write(tx)));
      }
      return outcomes;
    });
  }

  private async store(
    tx: Prisma.TransactionClient,
    tenantId: string,
    input: ScannerWriteInput,
    posted: { movementGroupId: string | null },
  ): Promise<ScannerWriteOutcome> {
    const fingerprint = fingerprintOf(input);
    const committedAt = new Date();
    const earlier = await tx.scannerWrite.findFirst({
      where: {
        tenant_id: tenantId,
        scanner_installation_id: input.installationRowId,
        user_id: input.userId,
        fingerprint,
        committed_at: {
          gte: new Date(committedAt.getTime() - DUPLICATE_MAX_GAP_MS),
          lte: new Date(committedAt.getTime() - DUPLICATE_MIN_GAP_MS),
        },
      },
      orderBy: { committed_at: 'desc' },
      select: { id: true, committed_at: true },
    });
    await tx.scannerWrite.create({
      data: {
        tenant_id: tenantId,
        scanner_installation_id: input.installationRowId,
        user_id: input.userId,
        operation: input.operation,
        catalog_item_id: input.catalogItemId,
        quantity: input.quantity,
        source_location_id: input.sourceLocationId ?? null,
        target_location_id: input.targetLocationId ?? null,
        purchase_order_item_id: input.purchaseOrderItemId ?? null,
        putaway_line_id: input.putawayLineId ?? null,
        movement_group_id: posted.movementGroupId,
        fingerprint,
        committed_at: committedAt,
        flagged_duplicate: earlier !== null,
        duplicate_of_id: earlier?.id ?? null,
      },
    });
    return {
      flagged: earlier !== null,
      hint: earlier ? duplicateHint(committedAt, earlier.committed_at) : null,
    };
  }
}

/** The target: the line when there is one, else the article, plus the bins. Quantity is not part of it. */
function targetOf(input: ScannerWriteInput): string[] {
  return [
    input.purchaseOrderItemId ?? input.putawayLineId ?? input.catalogItemId,
    input.sourceLocationId ?? '',
    input.targetLocationId ?? '',
  ];
}

/** A put-away line is locked as a whole, whatever shelf it goes to, so parallel scans of it add up. */
function lockKeyOf(tenantId: string, input: ScannerWriteInput): string {
  const target = input.putawayLineId ? [input.putawayLineId] : targetOf(input);
  return ['scanner_write', tenantId, ...target].join(':');
}

function fingerprintOf(input: ScannerWriteInput): string {
  return createHash('sha256')
    .update(
      [input.operation, ...targetOf(input), input.quantity.toFixed(3)].join(
        '|',
      ),
    )
    .digest('hex');
}

/** Whole minutes between two commits, at least 1: the "vor X min" of the hint. */
export function minutesBetween(now: Date, earlier: Date): number {
  return Math.max(1, Math.round((now.getTime() - earlier.getTime()) / 60_000));
}

function duplicateHint(now: Date, earlier: Date): string {
  const minutes = minutesBetween(now, earlier);
  return `Gleiche Buchung vor ${minutes} min erfolgreich. Doppelt erfasst?`;
}

/** Transaction-scoped advisory lock; the raw call is bound through bracket access like the other lock helpers. */
async function lockTarget(
  tx: Prisma.TransactionClient,
  key: string,
): Promise<void> {
  const executeRaw = tx['$executeRaw'].bind(tx) as (
    query: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
  await executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`;
}
