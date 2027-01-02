import { ConflictException, type Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { VehicleDocumentStorage } from '../vehicle-document/vehicle-document.storage.js';
import { removeStoredClaimFiles } from './warranty-claim.db.js';
import { WARRANTY_CLAIM_ERROR_CODES } from './warranty-claim.rules.js';

type Db = Pick<Prisma.TransactionClient, 'warrantyClaimDocument'>;

type Source = {
  tenantId: string;
  vehicleId: string;
  claimId: string;
  copyClaimId: string;
};

/** File copies already in the object store, waiting for the claim copy that gets them. */
export type StagedClaimFiles = {
  sourceIds: string[];
  rows: Prisma.WarrantyClaimDocumentCreateManyInput[];
};

/**
 * AUT-4234: every claim owns its files (AUT-4232), so a claim filed again gets its own objects. They are written
 * before the transaction, which can take long, and removed again if it fails.
 */
export async function stageClaimFileCopies(
  db: Db,
  storage: VehicleDocumentStorage,
  logger: Logger,
  { tenantId, vehicleId, claimId, copyClaimId }: Source,
): Promise<StagedClaimFiles> {
  const sources = await db.warrantyClaimDocument.findMany({
    where: { tenant_id: tenantId, warranty_claim_id: claimId },
  });
  const staged: StagedClaimFiles = { sourceIds: [], rows: [] };
  try {
    for (const source of sources) {
      const id = randomUUID();
      const stored = await storage.store({
        tenantId,
        vehicleId,
        documentId: id,
        extension: source.mime_type === 'application/pdf' ? 'pdf' : 'jpg',
        bytes: await storage.read({
          bucket: source.storage_bucket,
          key: source.storage_key,
        }),
        contentType: source.mime_type,
        folder: `warranty-claims/${copyClaimId}`,
      });
      staged.sourceIds.push(source.id);
      // Date and uploader stay those of the original file.
      staged.rows.push({
        ...source,
        id,
        warranty_claim_id: copyClaimId,
        storage_bucket: stored.bucket,
        storage_key: stored.key,
      });
    }
  } catch (error) {
    await removeStoredClaimFiles(storage, staged.rows, logger);
    throw error;
  }
  return staged;
}

/** Call under the claim lock: writes the rows, unless a file was added or removed since the copies were made. */
export async function attachStagedClaimFiles(
  tx: Db,
  { tenantId, claimId }: Pick<Source, 'tenantId' | 'claimId'>,
  { sourceIds, rows }: StagedClaimFiles,
): Promise<void> {
  const current = await tx.warrantyClaimDocument.findMany({
    where: { tenant_id: tenantId, warranty_claim_id: claimId },
    select: { id: true },
  });
  if (
    current.length !== sourceIds.length ||
    !current.every(({ id }) => sourceIds.includes(id))
  ) {
    throw new ConflictException({
      code: WARRANTY_CLAIM_ERROR_CODES.STATE_CHANGED,
      message:
        'The warranty claim changed while you were editing. Reload it and try again.',
    });
  }
  if (rows.length > 0) {
    await tx.warrantyClaimDocument.createMany({ data: rows });
  }
}
