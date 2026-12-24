import { Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  assertTenantAdmin,
  requireActiveCurrentUser,
} from '../site/site.authorization.js';
import { ImportAuditWriter } from './import-audit.writer.js';
import {
  loadOpenItemRestoreState,
  snapshotNoPrevious,
  snapshotNotCurrent,
  swapOpenItemSnapshots,
  type OpenItemRestoreState,
} from './legacy-open-item-restore.js';

/** Brings back the previous open item snapshot of a legal entity after a wrong import. */
@Injectable()
export class LegacyOpenItemRestoreService {
  private readonly audit: ImportAuditWriter;

  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly prisma: PrismaService,
    private readonly realtime: DashboardRealtimeService,
  ) {
    this.audit = new ImportAuditWriter(tenantContext);
  }

  private async legalEntityName(
    tenantId: string,
    legalEntityId: string,
  ): Promise<string> {
    const entity = await this.prisma.legalEntity.findFirst({
      where: { id: legalEntityId, tenant_id: tenantId },
      select: { name: true },
    });
    return entity?.name ?? '';
  }

  private async view(tenantId: string, state: OpenItemRestoreState) {
    return {
      legal_entity_name: await this.legalEntityName(
        tenantId,
        state.legalEntityId,
      ),
      current: state.current,
      previous: state.previous,
    };
  }

  async preview(jobId: string) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const state = await this.prisma.$transaction((tx) =>
      loadOpenItemRestoreState(tx, tenantId, jobId),
    );
    return this.view(tenantId, state);
  }

  /** `previousRunId` is the state the user confirmed; anything else published meanwhile is refused. */
  async restore(jobId: string, previousRunId: string) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    await requireActiveCurrentUser(this.prisma, this.tenantContext, tenantId);
    const state = await this.prisma.$transaction(async (tx) => {
      const before = await loadOpenItemRestoreState(tx, tenantId, jobId);
      // Same row lock as publishing; the state is read again once a concurrent publish has committed.
      await tx.legalEntity.updateMany({
        where: { id: before.legalEntityId, tenant_id: tenantId },
        data: { updatedAt: new Date() },
      });
      const locked = await loadOpenItemRestoreState(tx, tenantId, jobId);
      if (!locked.previous) {
        throw snapshotNoPrevious();
      }
      if (locked.previous.run_id !== previousRunId) {
        throw snapshotNotCurrent();
      }
      await swapOpenItemSnapshots(tx, tenantId, locked, previousRunId);
      await this.audit.writeSnapshotRestoreAudit(
        tx,
        tenantId,
        this.tenantContext.getAuthenticatedUser()!.userId,
        jobId,
        { replaced: locked.current, restored: locked.previous },
      );
      return { ...locked, previous: locked.previous };
    });
    // After the commit: the current snapshot changed, so open lists of other users reload (AUT-2985).
    this.realtime.emitEntityUpdated(tenantId, {
      type: 'LEGACY_OPEN_ITEM_SNAPSHOT',
      action: 'UPDATED',
      entityId: state.previous.run_id,
      asOf: state.previous.as_of,
    });
    return this.view(tenantId, state);
  }
}
