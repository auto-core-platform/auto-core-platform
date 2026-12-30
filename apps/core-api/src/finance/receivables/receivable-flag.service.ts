import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  InvoiceStatus,
  Prisma,
  type InvoiceDunningState,
} from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { loadMemberSiteIds } from './member-site-ids.js';
import { viennaToday } from './receivables-bucket.js';
import type { SetReceivableFlagDto } from './receivable-flag.dto.js';
import {
  RECEIVABLE_FLAG_KINDS,
  type ReceivableFlagKind,
} from './receivables-flag.js';
import type { ReceivableFlagDto } from './receivables.dto.js';

export const RECEIVABLE_FLAG_OPERATION = 'finance.receivables.flag';

/** The note is free text and stays out of the audit trail. */
function auditState(invoiceId: string, row: InvoiceDunningState | null) {
  return {
    invoiceId,
    blocked: row?.blocked ?? false,
    reason: row?.block_reason ?? null,
    blockUntil: row?.block_until?.toISOString().slice(0, 10) ?? null,
  };
}

/** AUT-4209: sets and removes the mark of one open item. */
@Injectable()
export class ReceivableFlagService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  async set(
    invoiceId: string,
    dto: SetReceivableFlagDto,
    now: Date = new Date(),
  ): Promise<ReceivableFlagDto> {
    const until = dto.until ?? null;
    if (until && until < viennaToday(now)) {
      throw new UnprocessableEntityException({
        code: 'RECEIVABLE_FLAG_UNTIL_PAST',
        message: 'The end date must not be in the past.',
      });
    }
    const note = dto.note?.trim() || null;
    const data = {
      blocked: true,
      block_reason: dto.kind,
      block_until: until ? new Date(until) : null,
      block_note: note,
    };
    await this.write(invoiceId, async (tx, tenantId) => {
      const where = { tenant_id: tenantId, invoice_id: invoiceId };
      return tx.invoiceDunningState.upsert({
        where: { tenant_id_invoice_id: where },
        create: { ...where, ...data },
        update: data,
      });
    });
    return { kind: dto.kind, note, until };
  }

  /** Removes the mark only; a block for another reason stays. */
  async clear(invoiceId: string): Promise<void> {
    await this.write(invoiceId, async (tx, _tenantId, before) => {
      const marked =
        before?.blocked &&
        RECEIVABLE_FLAG_KINDS.includes(
          before.block_reason as ReceivableFlagKind,
        );
      if (!marked) return null;
      // The row stays: it carries the dunning level.
      return tx.invoiceDunningState.update({
        where: { id: before.id },
        data: {
          blocked: false,
          block_reason: null,
          block_until: null,
          block_note: null,
        },
      });
    });
  }

  private async write(
    invoiceId: string,
    change: (
      tx: Prisma.TransactionClient,
      tenantId: string,
      before: InvoiceDunningState | null,
    ) => Promise<InvoiceDunningState | null>,
  ): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await loadMemberSiteIds(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: {
          tenant_id: tenantId,
          id: invoiceId,
          site_id: { in: siteIds },
          status: { not: InvoiceStatus.DRAFT },
        },
        select: { id: true },
      });
      if (!invoice) throw new NotFoundException();
      const before = await tx.invoiceDunningState.findFirst({
        where: { tenant_id: tenantId, invoice_id: invoiceId },
      });
      const after = await change(tx, tenantId, before);
      if (!after) return;
      await this.audit.recordTenantMutation(
        {
          entityType: 'InvoiceDunningState',
          entityId: after.id,
          action: before ? AuditLogAction.UPDATE : AuditLogAction.CREATE,
          source: RECEIVABLE_FLAG_OPERATION,
          before: auditState(invoiceId, before),
          after: auditState(invoiceId, after),
        },
        tx,
      );
    });
  }
}
