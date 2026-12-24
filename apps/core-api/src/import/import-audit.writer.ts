import { AuditActorType, AuditLogAction, Prisma } from '@prisma/client';
import type { ImportJobStatus } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  applyAuditFieldPolicy,
  applyAuditFieldPolicyToDiff,
} from '../audit/audit-field-policy.js';
import { buildImportAuditDiff } from './import-audit.util.js';
import { IMPORT_SOURCE } from './import.constants.js';
import type { ImportJobTotals } from './import.types.js';

export type ImportEntityAudit = {
  entityType: string;
  entityId: string;
  action: AuditLogAction;
  before: unknown;
  after: unknown;
};

/** Writes the audit entries of an import: one per changed entity, and one per job event. */
export class ImportAuditWriter {
  constructor(private readonly tenantContext: TenantContextService) {}

  async writeEntityAudit(
    tx: Prisma.TransactionClient,
    tenantId: string,
    actorUserId: string,
    importJobId: string,
    entityType: string,
    entityId: string,
    action: AuditLogAction,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    await tx.auditLog.create({
      data: this.entityAuditData(tenantId, actorUserId, importJobId, {
        entityType,
        entityId,
        action,
        before,
        after,
      }),
    });
  }

  /** The same entries for many records, in one statement. */
  async writeEntityAudits(
    tx: Prisma.TransactionClient,
    tenantId: string,
    actorUserId: string,
    importJobId: string,
    audits: ImportEntityAudit[],
  ): Promise<void> {
    await tx.auditLog.createMany({
      data: audits.map((audit) =>
        this.entityAuditData(tenantId, actorUserId, importJobId, audit),
      ),
    });
  }

  private entityAuditData(
    tenantId: string,
    actorUserId: string,
    importJobId: string,
    { entityType, entityId, action, before, after }: ImportEntityAudit,
  ): Prisma.AuditLogCreateManyInput {
    const authUser = this.tenantContext.getAuthenticatedUser();
    const diff = applyAuditFieldPolicyToDiff(
      entityType,
      buildImportAuditDiff(before, after),
    );
    const safeBefore = applyAuditFieldPolicy(entityType, before);
    const safeAfter = applyAuditFieldPolicy(entityType, after);
    return {
      tenant_id: tenantId,
      entity_type: entityType,
      entity_id: entityId,
      action,
      actor_user_id: actorUserId,
      actor_role: authUser?.role ?? null,
      actor_type: AuditActorType.USER,
      source: IMPORT_SOURCE,
      before: safeBefore ? safeBefore : Prisma.JsonNull,
      after: {
        ...(safeAfter && typeof safeAfter === 'object' ? safeAfter : {}),
        importJobId,
      },
      diff: (diff as Prisma.InputJsonValue) ?? Prisma.JsonNull,
    };
  }

  async writeImportJobAudit(
    client: Pick<Prisma.TransactionClient, 'auditLog'>,
    tenantId: string,
    actorUserId: string,
    jobId: string,
    event: 'created' | 'applied',
    totals?: ImportJobTotals,
  ): Promise<void> {
    const authUser = this.tenantContext.getAuthenticatedUser();
    await client.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'ImportJob',
        entity_id: jobId,
        action:
          event === 'created' ? AuditLogAction.CREATE : AuditLogAction.UPDATE,
        actor_user_id: actorUserId,
        actor_role: authUser?.role ?? null,
        actor_type: AuditActorType.USER,
        source: IMPORT_SOURCE,
        after: {
          event: `import_job.${event}`,
          importJobId: jobId,
          totals,
        },
      },
    });
  }
  async writeImportJobUndoAudit(
    client: Pick<Prisma.TransactionClient, 'auditLog'>,
    tenantId: string,
    actorUserId: string,
    jobId: string,
    outcome: {
      status: ImportJobStatus;
      deletedCount: number;
      restoredCount: number;
      blockedCount: number;
      blockedReasons?: Record<string, string>;
    },
  ): Promise<void> {
    await this.writeJobUpdate(client, tenantId, actorUserId, jobId, {
      event: 'import_job.undone',
      importJobId: jobId,
      outcome,
    });
  }

  async writeSnapshotRestoreAudit(
    client: Pick<Prisma.TransactionClient, 'auditLog'>,
    tenantId: string,
    actorUserId: string,
    jobId: string,
    states: { replaced: object; restored: object },
  ): Promise<void> {
    await this.writeJobUpdate(client, tenantId, actorUserId, jobId, {
      event: 'import_job.snapshot_restored',
      importJobId: jobId,
      ...states,
    });
  }

  private async writeJobUpdate(
    client: Pick<Prisma.TransactionClient, 'auditLog'>,
    tenantId: string,
    actorUserId: string,
    jobId: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    const authUser = this.tenantContext.getAuthenticatedUser();
    await client.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'ImportJob',
        entity_id: jobId,
        action: AuditLogAction.UPDATE,
        actor_user_id: actorUserId,
        actor_role: authUser?.role ?? null,
        actor_type: AuditActorType.USER,
        source: IMPORT_SOURCE,
        after: after as Prisma.InputJsonValue,
      },
    });
  }
}
