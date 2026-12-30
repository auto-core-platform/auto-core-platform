import { ConflictException } from '@nestjs/common';
import type { Prisma, TyreSet } from '@prisma/client';
import type { UpdateTyreSetDto } from './dto/tyre-set.dto.js';
import { closePreparationsOnPlacing } from './tyre-set-staging.close.js';
import { normalizeBinLabel } from './tyre-set-update.js';

/**
 * AUT-4176: a Fach changed under "Bearbeiten" is a move inside the same rack and belongs in the history.
 * Only a stored set has a place to move from, and the ledger allows MOVED for stored sets only.
 */
export async function recordEditedBinChange(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    siteId: string;
    existing: Pick<TyreSet, 'id' | 'status' | 'location_id' | 'bin_label'>;
    dto: Pick<UpdateTyreSetDto, 'binLabel'>;
    userId: string | null;
    occurredAt: Date;
  },
): Promise<void> {
  const { tenantId, existing, dto } = input;
  if (dto.binLabel === undefined) return;
  if (existing.status !== 'IN_STORAGE' || !existing.location_id) return;
  const binLabel = normalizeBinLabel(dto.binLabel);
  if (binLabel === normalizeBinLabel(existing.bin_label)) return;
  // Guards the "from" side of the entry against a move made since the set was read.
  const updated = await tx.tyreSet.updateMany({
    where: {
      id: existing.id,
      tenant_id: tenantId,
      site_id: input.siteId,
      status: existing.status,
      location_id: existing.location_id,
      bin_label: existing.bin_label,
    },
    data: { bin_label: binLabel },
  });
  if (updated.count === 0) {
    throw new ConflictException({ code: 'TYRE_SET_STATE_CHANGED' });
  }
  await tx.tyreSetEvent.create({
    data: {
      tenant_id: tenantId,
      tyre_set_id: existing.id,
      event_type: 'MOVED',
      occurred_at: input.occurredAt,
      from_location_id: existing.location_id,
      to_location_id: existing.location_id,
      from_bin_label: existing.bin_label,
      bin_label: binLabel,
      created_by_user_id: input.userId,
    },
  });
  await closePreparationsOnPlacing(tx, {
    tenantId,
    tyreSetId: existing.id,
    eventType: 'MOVED',
    userId: input.userId,
    at: input.occurredAt,
  });
}
