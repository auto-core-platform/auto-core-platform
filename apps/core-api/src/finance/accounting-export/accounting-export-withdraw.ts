import { ConflictException } from '@nestjs/common';
import { AuditActorType, AuditLogAction, type Prisma } from '@prisma/client';
import { BAD_DEBT_REASONS } from '../receivables/invoice-balance.js';
import type { TenantContextService } from '../../common/services/tenant-context.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { lockFinanceSettings } from '../fiscal-lock.helpers.js';
import { loadDeliveredKeys } from './accounting-export-delivery.js';
import {
  manifestKey,
  readManifest,
  type ManifestEntry,
} from './accounting-export-manifest.js';
import { REVERSAL_SUFFIX } from './accounting-export-write-off-ids.js';
import { exportRunFilename } from './accounting-export-summary.mapper.js';

export const ACCOUNTING_EXPORT_WITHDRAW_REASONS = [
  'NOT_IMPORTED',
  'DELETED_AT_TAX_ADVISER',
] as const;
export type AccountingExportWithdrawReason =
  (typeof ACCOUNTING_EXPORT_WITHDRAW_REASONS)[number];

/** Marks the booked row of a supplier bill difference, which is a vehicle ledger entry (AUT-4605). */
const BILL_DIFFERENCE_SUFFIX = ':bill';

type Tx = Prisma.TransactionClient;

const baseId = (id: string) =>
  id.replace(REVERSAL_SUFFIX, '').replace(BILL_DIFFERENCE_SUFFIX, '');

/** The ids of the entries of the given kinds, without their suffixes. */
function idsOf(
  entries: readonly ManifestEntry[],
  ...kinds: ManifestEntry['kind'][]
): string[] {
  return entries
    .filter((entry) => kinds.includes(entry.kind))
    .map((entry) => baseId(entry.id));
}

/**
 * Whether the later run corrects a document of the earlier one: a counter booking, a credit against its invoice or
 * bill, or a booking that changes its vehicle or cost. Such a run must be taken back first.
 */
async function correctsAny(
  tx: Tx,
  tenantId: string,
  earlier: readonly ManifestEntry[],
  later: readonly ManifestEntry[],
): Promise<boolean> {
  const earlierIds = new Set(earlier.map((entry) => baseId(entry.id)));
  const isCounter = (entry: ManifestEntry) =>
    entry.id.endsWith(REVERSAL_SUFFIX) && earlierIds.has(baseId(entry.id));
  // A down payment taken back in part books a negative amount for the same invoice.
  const isNegativePart = (entry: ManifestEntry) =>
    Boolean(entry.part && entry.bookedGross?.startsWith('-')) &&
    earlierIds.has(entry.id);
  if (later.some((entry) => isCounter(entry) || isNegativePart(entry))) {
    return true;
  }
  const lookups = await Promise.all(correctionLookups(tx, tenantId, later));
  return lookups.flat().some((id) => id !== null && earlierIds.has(id));
}

/** The documents the later run's entries refer back to. */
function correctionLookups(
  tx: Tx,
  tenantId: string,
  later: readonly ManifestEntry[],
): Promise<(string | null)[]>[] {
  const where = (ids: string[]) => ({ tenant_id: tenantId, id: { in: ids } });
  return [
    tx.creditNote
      .findMany({
        where: where(idsOf(later, 'CREDIT_NOTE')),
        select: { original_invoice_id: true },
      })
      .then((rows) => rows.map((row) => row.original_invoice_id)),
    // AUT-4237: money received on a written-off receivable corrects the write-offs of its invoice.
    tx.invoiceWriteOff
      .findMany({
        where: {
          tenant_id: tenantId,
          reason: { in: [...BAD_DEBT_REASONS] },
          invoice: {
            write_offs: {
              some: {
                id: { in: idsOf(later, 'WRITE_OFF') },
                reason: 'RECOVERY',
              },
            },
          },
        },
        select: { id: true },
      })
      .then((rows) => rows.map((row) => row.id)),
    tx.vendorCreditNote
      .findMany({
        where: where(idsOf(later, 'VENDOR_CREDIT_NOTE')),
        select: { purchase_invoice_id: true },
      })
      .then((rows) => rows.map((row) => row.purchase_invoice_id)),
    tx.purchaseInvoice
      .findMany({
        where: where(idsOf(later, 'PURCHASE_INVOICE')),
        select: { reverses_invoice_id: true },
      })
      .then((rows) => rows.map((row) => row.reverses_invoice_id)),
    tx.vehicleTradeInRevaluation
      .findMany({
        where: where(idsOf(later, 'VEHICLE_TRADE_IN_CORRECTION')),
        select: { vehicle_purchase_id: true },
      })
      .then((rows) => rows.map((row) => row.vehicle_purchase_id)),
    tx.invoice
      .findMany({
        where: {
          tenant_id: tenantId,
          vehicle_sale_id: { in: idsOf(later, 'VEHICLE_TRADE_IN_RETURN') },
        },
        select: { id: true },
      })
      .then((rows) => rows.map((row) => row.id)),
    tx.vehicleLedgerEntry
      .findMany({
        where: where(
          later
            .filter(
              (entry) =>
                entry.id.endsWith(BILL_DIFFERENCE_SUFFIX) ||
                entry.kind === 'VEHICLE_PREPARATION_COST' ||
                entry.kind === 'VEHICLE_COST_OF_SALE',
            )
            .map((entry) => baseId(entry.id)),
        ),
        select: { vehicle_purchase_id: true, reversal_of_id: true },
      })
      .then((rows) =>
        rows.flatMap((row) => [row.vehicle_purchase_id, row.reversal_of_id]),
      ),
  ];
}

/** Clears the "written once" marks of what no other run holds, so the next file contains it again. */
async function releaseMarks(
  tx: Tx,
  tenantId: string,
  released: readonly ManifestEntry[],
): Promise<void> {
  const booked = released.filter((entry) => !isReversalEntry(entry));
  const reversed = released.filter(isReversalEntry);
  const isBill = (entry: ManifestEntry) =>
    entry.id.endsWith(BILL_DIFFERENCE_SUFFIX);
  const where = (ids: string[]) => ({ tenant_id: tenantId, id: { in: ids } });
  const unbooked = { export_booked_at: null };
  const unreversed = { export_reversed_at: null };
  const payments = [
    'CUSTOMER_PAYMENT',
    'CUSTOMER_REFUND',
    'CUSTOMER_OFFSET',
  ] as const;

  await Promise.all([
    tx.invoiceWriteOff.updateMany({
      where: where(idsOf(booked, 'WRITE_OFF')),
      data: { exported_at: null },
    }),
    tx.payment.updateMany({
      where: where(idsOf(booked, ...payments)),
      data: { ...unbooked, export_booked_account: null },
    }),
    tx.payment.updateMany({
      where: where(idsOf(reversed, ...payments)),
      data: unreversed,
    }),
    tx.vehiclePurchase.updateMany({
      where: where(
        idsOf(
          booked.filter((entry) => !isBill(entry)),
          'VEHICLE_PURCHASE',
        ),
      ),
      data: unbooked,
    }),
    tx.vehiclePurchase.updateMany({
      where: where(
        idsOf(
          reversed.filter((entry) => !isBill(entry)),
          'VEHICLE_PURCHASE',
        ),
      ),
      data: unreversed,
    }),
    tx.vehiclePurchasePayment.updateMany({
      where: where(idsOf(booked, 'VEHICLE_PURCHASE_OFFSET')),
      data: unbooked,
    }),
    tx.vehiclePurchasePayment.updateMany({
      where: where(idsOf(reversed, 'VEHICLE_PURCHASE_OFFSET')),
      data: unreversed,
    }),
    tx.vehicleLedgerEntry.updateMany({
      where: where([
        ...idsOf(booked, 'VEHICLE_PREPARATION_COST', 'VEHICLE_COST_OF_SALE'),
        ...idsOf(released.filter(isBill), 'VEHICLE_PURCHASE'),
      ]),
      data: unbooked,
    }),
    tx.vehicleTradeInRevaluation.updateMany({
      where: where(idsOf(booked, 'VEHICLE_TRADE_IN_CORRECTION')),
      data: unbooked,
    }),
  ]);
}

function isReversalEntry(entry: ManifestEntry): boolean {
  return entry.id.endsWith(REVERSAL_SUFFIX);
}

export type WithdrawAccountingExportInput = {
  tenantId: string;
  userId: string;
  exportId: string;
  reason: AccountingExportWithdrawReason;
};

/**
 * AUT-4672 "Lauf zurücknehmen": the run and its file stay, its content counts as not delivered. Takes the same lock
 * as generating, so a new run never reads a half released state.
 */
export async function withdrawAccountingExport(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  { tenantId, userId, exportId, reason }: WithdrawAccountingExportInput,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockFinanceSettings(tx, tenantId);
    const run = await tx.accountingExport.findFirstOrThrow({
      where: { id: exportId, tenant_id: tenantId },
    });
    if (run.withdrawn_at) {
      throw new ConflictException({
        code: 'EXPORT_ALREADY_WITHDRAWN',
        message: 'This export run has already been taken back.',
      });
    }
    const entries = readManifest(run.document_manifest);
    const laterRuns = await tx.accountingExport.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: run.legal_entity_id,
        withdrawn_at: null,
        createdAt: { gt: run.createdAt },
      },
      orderBy: { createdAt: 'desc' },
    });
    for (const later of laterRuns) {
      const corrects = await correctsAny(
        tx,
        tenantId,
        entries,
        readManifest(later.document_manifest),
      );
      if (corrects) {
        const filename = exportRunFilename(later);
        throw new ConflictException({
          code: 'EXPORT_WITHDRAW_LATER_RUN_FIRST',
          message: `Take back the later run first: ${filename}.`,
          params: { filename },
        });
      }
    }

    await tx.accountingExport.updateMany({
      where: { id: run.id, tenant_id: tenantId, withdrawn_at: null },
      data: {
        withdrawn_at: new Date(),
        withdrawn_by_user_id: userId,
        withdrawn_reason: reason,
      },
    });
    const stillDelivered = await loadDeliveredKeys(
      tx,
      tenantId,
      run.legal_entity_id,
    );
    await releaseMarks(
      tx,
      tenantId,
      entries.filter((entry) => !stillDelivered.has(manifestKey(entry))),
    );
    await tx.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'AccountingExport',
        entity_id: run.id,
        action: AuditLogAction.UPDATE,
        actor_user_id: userId,
        actor_role: tenantContext.getAuthenticatedUser()?.role ?? null,
        actor_type: AuditActorType.USER,
        after: {
          event: 'accounting_export.withdrawn',
          reason,
          sha256: run.file_sha256,
        },
      },
    });
  });
}
