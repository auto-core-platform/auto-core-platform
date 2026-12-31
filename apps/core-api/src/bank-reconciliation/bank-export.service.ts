import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  PaymentMethod,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { lockFinanceSettings } from '../finance/fiscal-lock.helpers.js';
import { customerName } from '../finance/receivables/receivables-items.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertBankReconciliationRole } from './bank-access.js';
import {
  bankExportFileName,
  buildBankExportCsv,
  type BankExportLine,
} from './bank-export-csv.js';
import {
  legacyExportLines,
  loadPendingLegacyFilings,
  markLegacyFilingsExported,
} from './bank-legacy-filing.js';
import { loadTransferRemainders } from './bank-export-remainders.js';
import type {
  BankExportBatchDto,
  ListBankExportBatchesResponseDto,
} from './bank-export.dto.js';
import { bankExportNothingNew } from './bank-matching.errors.js';
import { loadBankAccess } from './bank-matching.query.js';

const DEFAULT_HISTORY_LIMIT = 20;

const PAYMENT_SELECT = {
  id: true,
  amount: true,
  currency: true,
  createdAt: true,
  bank_reversed_at: true,
  updatedAt: true,
  bank_export_batch_id: true,
  bank_transaction_id: true,
  transfer_date: true,
  transfer_reference: true,
  reversed_at: true,
  reversed_on: true,
  booked_on: true,
  invoice: {
    select: {
      invoice_number: true,
      customer: {
        select: { company_name: true, first_name: true, last_name: true },
      },
    },
  },
  bank_transaction: {
    select: {
      bank_ref: true,
      amount: true,
      reference_text: true,
      booking_date: true,
    },
  },
} satisfies Prisma.PaymentSelect;

type ExportPayment = Prisma.PaymentGetPayload<{
  select: typeof PAYMENT_SELECT;
}>;

const BATCH_SELECT = {
  id: true,
  legal_entity_id: true,
  sequence: true,
  file_name: true,
  allocation_count: true,
  reversal_count: true,
  createdAt: true,
  created_by_user: {
    select: { firstName: true, lastName: true, email: true },
  },
} satisfies Prisma.BankExportBatchSelect;

function toBatchDto(
  row: Prisma.BankExportBatchGetPayload<{ select: typeof BATCH_SELECT }>,
): BankExportBatchDto {
  const user = row.created_by_user;
  const name = user
    ? [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email
    : null;
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    sequence: row.sequence,
    file_name: row.file_name,
    allocation_count: row.allocation_count,
    reversal_count: row.reversal_count,
    created_by: name,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * The exportable state of one legal entity (all its sites, whoever exports): never exported payments, and reversals of
 * exported ones. Covers bank allocations and transfers recorded by hand on the invoice (value date, no statement line).
 */
function pendingWhere(
  tenantId: string,
  legalEntityId: string,
): Prisma.PaymentWhereInput {
  return {
    tenant_id: tenantId,
    legal_entity_id: legalEntityId,
    method: PaymentMethod.BANK_TRANSFER,
    AND: [
      {
        OR: [
          { bank_transaction_id: { not: null } },
          { transfer_date: { not: null } },
        ],
      },
      {
        OR: [
          { status: PaymentStatus.SETTLED, bank_export_batch_id: null },
          {
            status: PaymentStatus.REVERSED,
            bank_export_batch_id: { not: null },
            bank_reversal_batch_id: null,
          },
        ],
      },
    ],
  };
}

/** The statement fields of a line; a transfer recorded by hand carries its own value date and reference. */
function sourceFields(payment: ExportPayment) {
  const statement = payment.bank_transaction;
  const day =
    payment.booked_on ?? statement?.booking_date ?? payment.transfer_date;
  return {
    bankReference: statement?.bank_ref ?? '',
    referenceText:
      (statement ? statement.reference_text : payment.transfer_reference) ?? '',
    bookingDate: day?.toISOString().slice(0, 10) ?? null,
  };
}

/** A reversal points at the exported line and takes the amount back with a minus. */
function entryFields(payment: ExportPayment, reversalOf: Map<string, string>) {
  const batchId = reversalOf.get(payment.id);
  if (batchId === undefined) {
    const entryType = payment.bank_transaction ? 'ALLOCATION' : 'MANUAL';
    return {
      entryType,
      allocationId: payment.id,
      reversesAllocationId: null,
      reversesBatchId: null,
      amount: payment.amount.toFixed(2),
      entryAt: payment.createdAt,
    } as const;
  }
  return {
    entryType: 'REVERSAL',
    allocationId: `${payment.id}:R`,
    reversesAllocationId: payment.id,
    reversesBatchId: batchId,
    amount: payment.amount.negated().toFixed(2),
    entryAt: reversedAt(payment),
    // AUT-4612: a reversal has its own booking day.
    ...(payment.reversed_on
      ? { bookingDate: payment.reversed_on.toISOString().slice(0, 10) }
      : {}),
  } as const;
}

function toLine(
  payment: ExportPayment,
  remainder: string,
  reversalOf: Map<string, string>,
): BankExportLine {
  return {
    ...sourceFields(payment),
    ...entryFields(payment, reversalOf),
    invoiceNumber: payment.invoice.invoice_number ?? '',
    customerName: customerName(payment.invoice.customer),
    currency: payment.currency,
    transferRemainder: remainder,
  };
}

async function loadPendingLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
) {
  const pending = await tx.payment.findMany({
    where: pendingWhere(tenantId, legalEntityId),
    select: PAYMENT_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const legacy = await loadPendingLegacyFilings(tx, tenantId, legalEntityId);
  const legacyCount = legacy.filings.length + legacy.reversals.length;
  if (!pending.length && !legacyCount) throw bankExportNothingNew();
  // A reversal is exported when the allocation was exported before; the rest never left ACP.
  const reversals = pending
    .filter((payment) => Boolean(payment.bank_export_batch_id))
    .sort(
      (a, b) =>
        reversedAt(a).getTime() - reversedAt(b).getTime() ||
        a.id.localeCompare(b.id),
    );
  const allocations = pending.filter(
    (payment) => !payment.bank_export_batch_id,
  );
  const remainderOf = await loadTransferRemainders(tx, tenantId, [
    ...pending.flatMap((p) =>
      p.bank_transaction
        ? { id: p.bank_transaction_id!, amount: p.bank_transaction.amount }
        : [],
    ),
    ...[...legacy.filings, ...legacy.reversals].map((filing) => ({
      id: filing.bank_transaction_id,
      amount: filing.bank_transaction.amount,
    })),
  ]);
  const reversalOf = new Map(
    reversals.map((p) => [p.id, p.bank_export_batch_id!]),
  );
  const lines = [...allocations, ...reversals].map((payment) => {
    const transferId = payment.bank_transaction_id;
    // A transfer recorded by hand has no statement line and so no remainder.
    const remainder = transferId ? remainderOf(transferId) : '';
    return toLine(payment, remainder, reversalOf);
  });
  return {
    allocations,
    reversals,
    legacy,
    lines: [...lines, ...legacyExportLines(legacy, remainderOf)],
  };
}

async function markExported(
  tx: Prisma.TransactionClient,
  tenantId: string,
  batchId: string,
  allocations: ExportPayment[],
  reversals: ExportPayment[],
) {
  const [exported, reversed] = await Promise.all([
    tx.payment.updateMany({
      where: {
        tenant_id: tenantId,
        id: { in: allocations.map((p) => p.id) },
        bank_export_batch_id: null,
      },
      data: { bank_export_batch_id: batchId },
    }),
    tx.payment.updateMany({
      where: {
        tenant_id: tenantId,
        id: { in: reversals.map((p) => p.id) },
        bank_reversal_batch_id: null,
      },
      data: { bank_reversal_batch_id: batchId },
    }),
  ]);
  if (
    exported.count !== allocations.length ||
    reversed.count !== reversals.length
  ) {
    throw bankExportNothingNew();
  }
}

function reversedAt(payment: ExportPayment): Date {
  return payment.bank_reversed_at ?? payment.reversed_at ?? payment.updatedAt;
}

@Injectable()
export class BankExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** Creates the next incremental batch; entries are marked exported in the same transaction. */
  async createBatch(legalEntityId: string): Promise<BankExportBatchDto> {
    assertBankReconciliationRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      // The same lock confirm and undo take, so a retry or a parallel export cannot skip or duplicate an entry.
      await lockFinanceSettings(tx, tenantId);
      const { access, entityName } = await this.assertExportAccess(
        tx,
        tenantId,
        legalEntityId,
      );
      const { allocations, reversals, legacy, lines } = await loadPendingLines(
        tx,
        tenantId,
        legalEntityId,
      );
      const allocationCount = allocations.length + legacy.filings.length;
      const reversalCount = reversals.length + legacy.reversals.length;

      const last = await tx.bankExportBatch.aggregate({
        where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
        _max: { sequence: true },
      });
      const sequence = (last._max.sequence ?? 0) + 1;
      const id = randomUUID();
      const content = buildBankExportCsv(id, lines);
      const batch = await tx.bankExportBatch.create({
        data: {
          id,
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
          sequence,
          file_name: bankExportFileName(entityName, new Date(), sequence),
          content,
          content_sha256: createHash('sha256').update(content).digest('hex'),
          allocation_count: allocationCount,
          reversal_count: reversalCount,
          created_by_user_id: access.userId,
        },
        select: BATCH_SELECT,
      });
      await markExported(tx, tenantId, id, allocations, reversals);
      if (!(await markLegacyFilingsExported(tx, tenantId, id, legacy))) {
        throw bankExportNothingNew();
      }
      await this.audit(tx, access.userId, tenantId, {
        id,
        legalEntityId,
        sequence,
        allocations: allocationCount,
        reversals: reversalCount,
      });
      return toBatchDto(batch);
    });
  }

  private async assertExportAccess(
    tx: Prisma.TransactionClient,
    tenantId: string,
    legalEntityId: string,
  ) {
    const settings = await tx.financeSettings.findFirst({
      where: { tenant_id: tenantId },
      select: { bank_reconciliation_enabled: true },
    });
    if (!settings?.bank_reconciliation_enabled) throw new NotFoundException();
    const access = await loadBankAccess(tx, this.tenantContext, tenantId);
    if (!access.legalEntityIds.includes(legalEntityId)) {
      throw new NotFoundException();
    }
    const entity = await tx.legalEntity.findFirst({
      where: { tenant_id: tenantId, id: legalEntityId },
      select: { name: true },
    });
    if (!entity) throw new NotFoundException();
    return { access, entityName: entity.name };
  }

  private async audit(
    tx: Prisma.TransactionClient,
    userId: string,
    tenantId: string,
    batch: {
      id: string;
      legalEntityId: string;
      sequence: number;
      allocations: number;
      reversals: number;
    },
  ) {
    const actor = this.tenantContext.getAuthenticatedUser();
    await tx.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'BankExportBatch',
        entity_id: batch.id,
        action: AuditLogAction.CREATE,
        actor_user_id: userId,
        actor_role: actor?.role ?? null,
        actor_type: AuditActorType.USER,
        after: {
          event: 'bank_reconciliation.export',
          legalEntityId: batch.legalEntityId,
          sequence: batch.sequence,
          allocations: batch.allocations,
          reversals: batch.reversals,
        },
      },
    });
  }

  async listBatches(
    legalEntityId: string,
    cursor: string | undefined,
    limit = DEFAULT_HISTORY_LIMIT,
  ): Promise<ListBankExportBatchesResponseDto> {
    assertBankReconciliationRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const access = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    if (!access.legalEntityIds.includes(legalEntityId)) {
      throw new NotFoundException();
    }
    const rows = await this.prisma.bankExportBatch.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        ...(cursor ? { sequence: { lt: Number(cursor) } } : {}),
      },
      orderBy: [{ sequence: 'desc' }],
      take: limit + 1,
      select: BATCH_SELECT,
    });
    const page = rows.slice(0, limit);
    return {
      data: page.map(toBatchDto),
      meta: {
        nextCursor:
          rows.length > limit ? String(page[page.length - 1].sequence) : null,
      },
    };
  }

  /** The stored file of a batch, byte for byte. */
  async download(id: string): Promise<{ fileName: string; content: string }> {
    assertBankReconciliationRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const access = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const batch = await this.prisma.bankExportBatch.findFirst({
      where: {
        tenant_id: tenantId,
        id,
        legal_entity_id: { in: access.legalEntityIds },
      },
      select: { file_name: true, content: true },
    });
    if (!batch) throw new NotFoundException();
    return { fileName: batch.file_name, content: batch.content };
  }
}
