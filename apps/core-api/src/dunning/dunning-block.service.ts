import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditLogAction, DunningBlockReason, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  DunningBlockStateDto,
  SetDunningBlockDto,
} from './dunning-block.dto.js';

/** Audit source and permission operation of every block change. */
export const DUNNING_BLOCK_OPERATION = 'finance.dunning.block.update';

const NOT_BLOCKED: DunningBlockStateDto = {
  blocked: false,
  reason: null,
  blockUntil: null,
};

type BlockRow = {
  reason: DunningBlockReason | null;
  block_until: Date | null;
};

function toState(row: BlockRow | null | undefined): DunningBlockStateDto {
  if (!row?.reason) return { ...NOT_BLOCKED };
  return {
    blocked: true,
    reason: row.reason,
    blockUntil: row.block_until?.toISOString().slice(0, 10) ?? null,
  };
}

function parseBlock(dto: SetDunningBlockDto): {
  reason: DunningBlockReason;
  blockUntil: Date | null;
} {
  if (!dto.reason) {
    throw new UnprocessableEntityException({
      code: 'DUNNING_BLOCK_REASON_REQUIRED',
      message: 'A dunning block requires a reason.',
    });
  }
  return {
    reason: dto.reason,
    blockUntil: dto.blockUntil ? new Date(dto.blockUntil.slice(0, 10)) : null,
  };
}

@Injectable()
export class DunningBlockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  async getCustomerBlock(customerId: string): Promise<DunningBlockStateDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertCustomer(this.prisma, tenantId, customerId);
    return toState(
      await this.prisma.customerDunningBlock.findFirst({
        where: { tenant_id: tenantId, customer_id: customerId },
      }),
    );
  }

  async getInvoiceBlock(invoiceId: string): Promise<DunningBlockStateDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertInvoice(this.prisma, tenantId, invoiceId);
    return invoiceState(
      await this.prisma.invoiceDunningState.findFirst({
        where: { tenant_id: tenantId, invoice_id: invoiceId },
      }),
    );
  }

  async setCustomerBlock(
    customerId: string,
    dto: SetDunningBlockDto,
  ): Promise<DunningBlockStateDto> {
    const block = parseBlock(dto);
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      await this.assertCustomer(tx, tenantId, customerId);
      const where = { tenant_id: tenantId, customer_id: customerId };
      const before = await tx.customerDunningBlock.findFirst({ where });
      const data = { reason: block.reason, block_until: block.blockUntil };
      const after = await tx.customerDunningBlock.upsert({
        where: { tenant_id_customer_id: where },
        create: { ...where, ...data },
        update: data,
      });
      await this.record(tx, 'CustomerDunningBlock', after.id, customerId, {
        action: before ? AuditLogAction.UPDATE : AuditLogAction.CREATE,
        before: toState(before),
        after: toState(after),
      });
      return toState(after);
    });
  }

  async clearCustomerBlock(customerId: string): Promise<DunningBlockStateDto> {
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      await this.assertCustomer(tx, tenantId, customerId);
      const before = await tx.customerDunningBlock.findFirst({
        where: { tenant_id: tenantId, customer_id: customerId },
      });
      if (before) {
        await tx.customerDunningBlock.delete({ where: { id: before.id } });
        await this.record(tx, 'CustomerDunningBlock', before.id, customerId, {
          action: AuditLogAction.DELETE,
          before: toState(before),
          after: toState(null),
        });
      }
      return toState(null);
    });
  }

  async setInvoiceBlock(
    invoiceId: string,
    dto: SetDunningBlockDto,
  ): Promise<DunningBlockStateDto> {
    const block = parseBlock(dto);
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      await this.assertInvoice(tx, tenantId, invoiceId);
      const where = { tenant_id: tenantId, invoice_id: invoiceId };
      const before = await tx.invoiceDunningState.findFirst({ where });
      const data = {
        blocked: true,
        block_reason: block.reason,
        block_until: block.blockUntil,
        // AUT-4209: the note belongs to the block it was written for.
        block_note: null,
      };
      const after = await tx.invoiceDunningState.upsert({
        where: { tenant_id_invoice_id: where },
        create: { ...where, ...data },
        update: data,
      });
      await this.record(tx, 'InvoiceDunningState', after.id, invoiceId, {
        action: before ? AuditLogAction.UPDATE : AuditLogAction.CREATE,
        before: invoiceState(before),
        after: invoiceState(after),
      });
      return invoiceState(after);
    });
  }

  async clearInvoiceBlock(invoiceId: string): Promise<DunningBlockStateDto> {
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      await this.assertInvoice(tx, tenantId, invoiceId);
      const before = await tx.invoiceDunningState.findFirst({
        where: { tenant_id: tenantId, invoice_id: invoiceId },
      });
      if (!before?.blocked) return toState(null);
      // The row stays: it carries the dunning level.
      const after = await tx.invoiceDunningState.update({
        where: { id: before.id },
        data: {
          blocked: false,
          block_reason: null,
          block_until: null,
          block_note: null,
        },
      });
      await this.record(tx, 'InvoiceDunningState', after.id, invoiceId, {
        action: AuditLogAction.UPDATE,
        before: invoiceState(before),
        after: invoiceState(after),
      });
      return toState(null);
    });
  }

  private async assertCustomer(
    tx: Prisma.TransactionClient,
    tenantId: string,
    customerId: string,
  ) {
    const found = await tx.customer.findFirst({
      where: { tenant_id: tenantId, id: customerId },
      select: { id: true },
    });
    if (!found) throw new NotFoundException();
  }

  private async assertInvoice(
    tx: Prisma.TransactionClient,
    tenantId: string,
    invoiceId: string,
  ) {
    const found = await tx.invoice.findFirst({
      where: { tenant_id: tenantId, id: invoiceId },
      select: { id: true },
    });
    if (!found) throw new NotFoundException();
  }

  private record(
    tx: Prisma.TransactionClient,
    entityType: string,
    entityId: string,
    subjectId: string,
    change: {
      action: AuditLogAction;
      before: DunningBlockStateDto;
      after: DunningBlockStateDto;
    },
  ) {
    const subject =
      entityType === 'CustomerDunningBlock'
        ? { customerId: subjectId }
        : { invoiceId: subjectId };
    return this.audit.recordTenantMutation(
      {
        entityType,
        entityId,
        action: change.action,
        source: DUNNING_BLOCK_OPERATION,
        before: { ...subject, ...change.before },
        after: { ...subject, ...change.after },
      },
      tx,
    );
  }
}

function invoiceState(
  row: {
    blocked: boolean;
    block_reason: DunningBlockReason | null;
    block_until: Date | null;
  } | null,
): DunningBlockStateDto {
  if (!row?.blocked) return toState(null);
  return toState({ reason: row.block_reason, block_until: row.block_until });
}
