import { AuditLogAction, ImportEntityType, type Prisma } from '@prisma/client';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { createExternalMappings } from './import-external-id.store.js';
import { recordImportRowEntityId } from './import-row-snapshot.util.js';
import type { ImportApplyJob } from './import-type-handler.js';

const TYPE = ImportEntityType.OPEN_WORKSHOP_ORDER;

export type OpenOrderApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
  /** After this attempt the runner gives up on a write conflict. */
  isLastAttempt: boolean;
};

export type CreatedRecord = {
  rowNo: number;
  entity: string;
  id: string;
  mappingKeys: string[];
  after: Record<string, unknown>;
};

/** Writes the mappings, the ACP id of the row and the audit entry of every created record. */
export async function recordCreated(
  tx: Prisma.TransactionClient,
  ctx: OpenOrderApplyContext,
  created: CreatedRecord[],
): Promise<void> {
  const { tenantId, job } = ctx;
  await createExternalMappings(
    tx,
    created.flatMap(({ id, mappingKeys }) =>
      mappingKeys.map((external_id) => ({
        tenant_id: tenantId,
        entity_type: TYPE,
        source_system: job.source_system,
        external_id,
        entity_id: id,
        first_seen_import_job_id: job.id,
      })),
    ),
  );
  for (const { rowNo, id } of created) {
    await recordImportRowEntityId(tx, tenantId, job.id, rowNo, id);
  }
  await ctx.audit.writeEntityAudits(
    tx,
    tenantId,
    ctx.actorUserId,
    job.id,
    created.map(({ entity, id, after }) => ({
      entityType: entity,
      entityId: id,
      action: AuditLogAction.CREATE,
      before: null,
      after,
    })),
  );
}
