import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditLogAction, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { assertTenantAdmin } from '../site/site.authorization.js';
import type { UnlockFiscalPeriodDto } from './dto/fiscal-period-unlock.dto.js';
import { FinanceService } from './finance.service.js';
import { lockFinanceSettings } from './fiscal-lock.helpers.js';
import {
  ensureLegalEntityFinanceSettings,
  loadExportLockDate,
  mirrorPrimaryUnlockToTenantSettings,
  resolveLegalEntityId,
} from './legal-entity-finance-settings.helpers.js';

export const FISCAL_PERIOD_UNLOCK_FORBIDDEN_CODE =
  'FISCAL_PERIOD_UNLOCK_FORBIDDEN';
export const FISCAL_PERIOD_UNLOCK_NOT_EARLIER_CODE =
  'FISCAL_PERIOD_UNLOCK_NOT_EARLIER';

const isoDay = (date: Date): string => date.toISOString().slice(0, 10);
const startOfDay = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

export function periodUnlockForbidden(): ForbiddenException {
  return new ForbiddenException({
    code: FISCAL_PERIOD_UNLOCK_FORBIDDEN_CODE,
    message: 'Only the owner or an admin may unlock a locked period.',
  });
}

/** Only an earlier day (or no lock at all) reopens something; everything else is not an unlock. */
function assertReopensPeriod(
  current: Date | null,
  next: string | null,
): asserts current is Date {
  if (current && (next === null || next < isoDay(current))) {
    return;
  }
  throw new UnprocessableEntityException({
    code: FISCAL_PERIOD_UNLOCK_NOT_EARLIER_CODE,
    message: 'The new lock date must be earlier than the current one.',
  });
}

/** AUT-2921 (ADR-0003): the one way to move a fiscal lock date back, for OWNER and ADMIN, with a reason. */
@Injectable()
export class FiscalPeriodUnlockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly audit: AuditService,
    private readonly finance: FinanceService,
  ) {}

  /** Current lock date and the accounting exports that already cover the period to be reopened. */
  async preview(legalEntityId?: string, newLockDate?: string) {
    this.assertMayUnlock();
    const tenantId = await this.tenantContext.getTenantId();
    const entityId = await this.resolveEntity(
      this.prisma,
      tenantId,
      legalEntityId,
    );
    const current = await loadExportLockDate(this.prisma, tenantId, entityId);
    if (!current) {
      return { currentLockDate: null, exports: [] };
    }
    const exportRuns = await this.prisma.accountingExport.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: entityId,
        withdrawn_at: null,
        date_from: { lte: current },
        ...(newLockDate && { date_to: { gt: startOfDay(newLockDate) } }),
      },
      orderBy: [{ date_from: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, date_from: true, date_to: true, createdAt: true },
    });
    return {
      currentLockDate: isoDay(current),
      exports: exportRuns.map((run) => ({
        id: run.id,
        dateFrom: isoDay(run.date_from),
        dateTo: isoDay(run.date_to),
        createdAt: run.createdAt.toISOString(),
      })),
    };
  }

  async unlock(data: UnlockFiscalPeriodDto, legalEntityId?: string) {
    this.assertMayUnlock();
    const tenantId = await this.tenantContext.getTenantId();
    const tenantSettings = await this.finance.ensureTenantSettings(tenantId);
    return this.prisma.$transaction(async (tx) => {
      // Same row lock as every booking, so nothing is checked against a half-moved date.
      await lockFinanceSettings(tx, tenantId);
      const entityId = await this.resolveEntity(tx, tenantId, legalEntityId);
      const current = await ensureLegalEntityFinanceSettings(
        tx,
        tenantId,
        entityId,
      );
      const oldLockDate = current.lock_date;
      assertReopensPeriod(oldLockDate, data.new_lock_date);
      const lockDate = data.new_lock_date
        ? startOfDay(data.new_lock_date)
        : null;
      await tx.legalEntityFinanceSettings.update({
        where: { id: current.id, tenant_id: tenantId },
        data: { lock_date: lockDate },
      });
      await mirrorPrimaryUnlockToTenantSettings(
        tx,
        tenantId,
        entityId,
        lockDate,
      );
      await this.recordUnlock(tx, tenantId, entityId, {
        settingsId: tenantSettings.id,
        before: oldLockDate,
        after: lockDate,
        reason: data.reason,
      });
      return { lockDate: data.new_lock_date };
    });
  }

  /** History entry: person and time come from the request, the rest is written here. */
  private async recordUnlock(
    tx: Prisma.TransactionClient,
    tenantId: string,
    legalEntityId: string,
    change: {
      settingsId: string;
      before: Date;
      after: Date | null;
      reason: string;
    },
  ): Promise<void> {
    const entity = await tx.legalEntity.findFirstOrThrow({
      where: { id: legalEntityId, tenant_id: tenantId },
      select: { name: true },
    });
    const before = { lock_date: change.before.toISOString() };
    const after = {
      lock_date: change.after?.toISOString() ?? null,
      unlock_reason: change.reason,
      legal_entity_name: entity.name,
    };
    await this.audit.recordTenantMutation(
      {
        entityType: 'FinanceSettings',
        entityId: change.settingsId,
        action: AuditLogAction.UPDATE,
        before,
        after,
        changedFields: Object.keys(after).sort(),
        diff: {
          lock_date: { before: before.lock_date, after: after.lock_date },
          unlock_reason: { before: null, after: after.unlock_reason },
          legal_entity_name: { before: null, after: entity.name },
        },
      },
      tx,
    );
  }

  private async resolveEntity(
    db: Prisma.TransactionClient,
    tenantId: string,
    legalEntityId: string | undefined,
  ): Promise<string> {
    const activeSite = legalEntityId
      ? null
      : ((await this.siteContext.tryGetSite?.()) ?? null);
    const entityId = await resolveLegalEntityId(db, tenantId, {
      legalEntityId,
      siteId: activeSite?.id,
    });
    if (!entityId) {
      throw new NotFoundException('Legal entity not found.');
    }
    return entityId;
  }

  private assertMayUnlock(): void {
    try {
      assertTenantAdmin(this.tenantContext);
    } catch {
      throw periodUnlockForbidden();
    }
  }
}
