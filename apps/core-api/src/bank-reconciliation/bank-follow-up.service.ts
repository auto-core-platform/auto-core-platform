import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  BankTransactionStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { lockFinanceSettings } from '../finance/fiscal-lock.helpers.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertBankReconciliationRole } from './bank-access.js';
import type { BankFollowUpHandledDto } from './bank-export.dto.js';
import { bankFollowUpNotOpen } from './bank-matching.errors.js';
import { loadBankAccess } from './bank-matching.query.js';

/** Where the follow-up list looks: matched credits with an open remainder not yet handled in accounting. */
export const BANK_FOLLOW_UP_WHERE = {
  status: BankTransactionStatus.MATCHED,
  has_open_remainder: true,
  accounting_handled_at: null,
} as const;

@Injectable()
export class BankFollowUpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** Marks the follow-up as handled in accounting; changes no allocation, status or version. */
  async markHandled(id: string, note: string): Promise<BankFollowUpHandledDto> {
    assertBankReconciliationRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      await lockFinanceSettings(tx, tenantId);
      const settings = await tx.financeSettings.findFirst({
        where: { tenant_id: tenantId },
        select: { bank_reconciliation_enabled: true },
      });
      if (!settings?.bank_reconciliation_enabled) throw new NotFoundException();
      const access = await loadBankAccess(tx, this.tenantContext, tenantId);
      const transfer = await tx.bankTransaction.findFirst({
        where: {
          tenant_id: tenantId,
          id,
          legal_entity_id: { in: access.legalEntityIds },
        },
        select: { id: true },
      });
      if (!transfer) throw new NotFoundException();

      const handledAt = new Date();
      const trimmed = note.trim();
      const updated = await tx.bankTransaction.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          legal_entity_id: { in: access.legalEntityIds },
          ...BANK_FOLLOW_UP_WHERE,
        },
        data: {
          accounting_handled_at: handledAt,
          accounting_handled_by: access.userId,
          accounting_handled_note: trimmed,
        },
      });
      if (updated.count !== 1) throw bankFollowUpNotOpen();

      const actor = this.tenantContext.getAuthenticatedUser();
      await tx.auditLog.create({
        data: {
          tenant_id: tenantId,
          entity_type: 'BankTransaction',
          entity_id: id,
          action: AuditLogAction.UPDATE,
          actor_user_id: access.userId,
          actor_role: actor?.role ?? null,
          actor_type: AuditActorType.USER,
          before: { accountingHandled: false },
          after: {
            event: 'bank_reconciliation.follow_up_handled',
            accountingHandled: true,
            note: trimmed,
          },
        },
      });
      return { id, accounting_handled_at: handledAt.toISOString() };
    });
  }
}
