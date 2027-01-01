import { ConflictException, Injectable, Logger } from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  WarrantyClaimStatus,
  WarrantyClaimType,
  WorkshopOrderStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { VehicleDocumentStorage } from '../vehicle-document/vehicle-document.storage.js';
import { BILLING_INVOICE_STATUS } from '../workshop/workshop-billed-line.guard.js';
import {
  toWarrantyClaimResponse,
  type WarrantyClaimResponse,
  type WarrantyClaimRow,
} from './warranty-claim.mapper.js';
import {
  WARRANTY_CLAIM_ERROR_CODES,
  assertWarrantyClaimTransition,
  diffWarrantyClaimSnapshots,
} from './warranty-claim.rules.js';
import {
  WarrantyClaimStore,
  toClaimAuditState,
  type WarrantyClaimDb,
} from './warranty-claim.store.js';
import {
  attachStagedClaimFiles,
  stageClaimFileCopies,
  type StagedClaimFiles,
} from './warranty-claim-document.copy.js';
import { removeStoredClaimFiles } from './warranty-claim.db.js';
import { lockClaimRow } from './warranty-claim.service.js';

type Claim = { tenantId: string; orderId: string; claimId: string };

/**
 * AUT-4234: what comes after the manufacturer's decision. A rejected claim is filed again as a draft
 * copy, and a wrongly recorded decision is taken back while nothing of it has been billed.
 */
@Injectable()
export class WarrantyClaimDecisionService {
  private readonly logger = new Logger(WarrantyClaimDecisionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: WarrantyClaimStore,
    private readonly documentStorage: VehicleDocumentStorage,
  ) {}

  /** Closes the rejected claim and creates its draft copy; both happen or neither does. */
  async refile(
    orderId: string,
    claimId: string,
    type: WarrantyClaimType,
  ): Promise<WarrantyClaimResponse> {
    const { tenantId, siteId } = await this.store.resolveScope();
    const order = await this.store.findOrderInSite(tenantId, siteId, orderId);
    const ids = { tenantId, orderId, claimId };
    // Refused here before any file is copied, and again under the lock.
    assertRejected(await this.load(this.prisma, ids));
    const copyId = randomUUID();
    const files = await stageClaimFileCopies(
      this.prisma,
      this.documentStorage,
      this.logger,
      {
        tenantId,
        vehicleId: order.vehicle_id,
        claimId,
        copyClaimId: copyId,
      },
    );
    try {
      return await this.closeAndCopy(ids, copyId, type, files);
    } catch (error) {
      await removeStoredClaimFiles(
        this.documentStorage,
        files.rows,
        this.logger,
      );
      throw error;
    }
  }

  private closeAndCopy(
    ids: Claim,
    copyId: string,
    type: WarrantyClaimType,
    files: StagedClaimFiles,
  ): Promise<WarrantyClaimResponse> {
    const { tenantId, orderId, claimId } = ids;
    return this.prisma.$transaction(async (tx) => {
      // Locked first, so a second re-file of the same claim waits and then finds it closed.
      await lockClaimRow(tx, tenantId, orderId, claimId);
      const current = await this.load(tx, ids);
      assertRejected(current);
      const actorUserId = await this.store.findAuditActorId(tx, tenantId);

      // Closed before the copy: a line belongs to one open claim at a time.
      await this.write(tx, ids, current.status, {
        status: WarrantyClaimStatus.CLOSED,
        closed_at: new Date(),
      });
      await this.auditUpdate(tx, ids, actorUserId, current);

      await this.copyAsDraft(tx, ids, current, { id: copyId, type });
      await attachStagedClaimFiles(tx, ids, files);
      const copy = await this.load(tx, { ...ids, claimId: copyId });
      await this.store.audit(tx, {
        entityId: copyId,
        action: AuditLogAction.CREATE,
        actorUserId,
        after: toClaimAuditState(copy),
      });
      return toWarrantyClaimResponse(copy);
    });
  }

  /** Back to "submitted": the decision, the promised amount and its bearer are removed. */
  async revertDecision(
    orderId: string,
    claimId: string,
  ): Promise<WarrantyClaimResponse> {
    const { tenantId, siteId } = await this.store.resolveScope();
    await this.store.findOrderInSite(tenantId, siteId, orderId);
    const ids = { tenantId, orderId, claimId };

    return this.prisma.$transaction(async (tx) => {
      // Tasks first, as invoicing does, so no invoice is issued between the check and the write.
      await this.lockOrderTasks(tx, tenantId, orderId);
      await lockClaimRow(tx, tenantId, orderId, claimId);
      const current = await this.load(tx, ids);
      if (
        current.status !== WarrantyClaimStatus.APPROVED &&
        current.status !== WarrantyClaimStatus.REJECTED
      ) {
        // Reports the refused move; DRAFT, SUBMITTED and CLOSED have no decision to take back.
        assertWarrantyClaimTransition(
          current.status,
          WarrantyClaimStatus.SUBMITTED_EXTERNALLY,
        );
      }
      await this.assertNothingBilled(tx, { ...ids, siteId }, current);
      const actorUserId = await this.store.findAuditActorId(tx, tenantId);

      await this.write(tx, ids, current.status, {
        status: WarrantyClaimStatus.SUBMITTED_EXTERNALLY,
        decision_date: null,
        decision_note: null,
        decision_outcome: null,
        approved_amount_net: null,
        difference_bearer: null,
      });
      return toWarrantyClaimResponse(
        await this.auditUpdate(tx, ids, actorUserId, current),
      );
    });
  }

  private load(
    tx: WarrantyClaimDb,
    { tenantId, orderId, claimId }: Claim,
  ): Promise<WarrantyClaimRow> {
    return this.store.loadClaimRow(tx, tenantId, orderId, claimId);
  }

  /** Guarded write: fails if the status moved although the row is locked. */
  private async write(
    tx: Prisma.TransactionClient,
    { tenantId, orderId, claimId }: Claim,
    status: WarrantyClaimStatus,
    data: Prisma.WarrantyClaimUpdateManyMutationInput,
  ): Promise<void> {
    const result = await tx.warrantyClaim.updateMany({
      where: {
        id: claimId,
        tenant_id: tenantId,
        workshop_order_id: orderId,
        status,
      },
      data,
    });
    if (result.count !== 1) {
      throw new ConflictException({
        code: WARRANTY_CLAIM_ERROR_CODES.STATE_CHANGED,
        message:
          'The warranty claim changed while you were editing. Reload it and try again.',
      });
    }
  }

  /** Records what the write changed and returns the claim as it is now. */
  private async auditUpdate(
    tx: Prisma.TransactionClient,
    ids: Claim,
    actorUserId: string | undefined,
    current: WarrantyClaimRow,
  ): Promise<WarrantyClaimRow> {
    const row = await this.load(tx, ids);
    const before = toClaimAuditState(current);
    const after = toClaimAuditState(row);
    await this.store.audit(tx, {
      entityId: ids.claimId,
      action: AuditLogAction.UPDATE,
      actorUserId,
      before,
      after,
      diff: diffWarrantyClaimSnapshots(before, after),
    });
    return row;
  }

  /** A draft with the content of the rejected claim. Decision, OEM reference and PDF start empty. */
  private async copyAsDraft(
    tx: Prisma.TransactionClient,
    { tenantId, orderId, claimId }: Claim,
    source: WarrantyClaimRow,
    { id, type }: { id: string; type: WarrantyClaimType },
  ): Promise<void> {
    await tx.warrantyClaim.create({
      data: {
        id,
        tenant_id: tenantId,
        workshop_order_id: orderId,
        type,
        status: WarrantyClaimStatus.DRAFT,
        complaint: source.complaint,
        cause_correction: source.cause_correction,
        claimed_amount_net: source.claimed_amount_net,
        claim_data: source.claim_data ?? Prisma.DbNull,
        causing_part_line_item_id: source.causing_part_line_item_id,
        main_labour_line_item_id: source.main_labour_line_item_id,
        approval_request_id: source.approval_request_id,
        refiled_from_claim_id: claimId,
      },
    });
    await tx.warrantyClaimLine.createMany({
      data: source.lines.map((line) => ({
        tenant_id: tenantId,
        warranty_claim_id: id,
        workshop_task_line_item_id: line.workshop_task_line_item_id,
        line_type: line.line_type,
        item_no: line.item_no,
        description: line.description,
        quantity: line.quantity,
        unit_price: line.unit_price,
        net_amount: line.net_amount,
      })),
    });
  }

  /** The decision stays once one of the claim's lines is billed, or the order was closed without an invoice. */
  private async assertNothingBilled(
    tx: Prisma.TransactionClient,
    { tenantId, siteId, orderId, claimId }: Claim & { siteId: string },
    claim: WarrantyClaimRow,
  ): Promise<void> {
    const billed = await tx.invoiceItem.findFirst({
      where: {
        tenant_id: tenantId,
        invoice: { fully_credited_at: null, status: BILLING_INVOICE_STATUS },
        OR: [
          { warranty_claim_id: claimId },
          { invoice: { warranty_claim_id: claimId } },
          {
            workshop_task_line_item_id: {
              in: claim.lines.map((line) => line.workshop_task_line_item_id),
            },
          },
        ],
      },
      select: { id: true },
    });
    if (
      billed ||
      (await this.closedWithoutInvoice(tx, tenantId, siteId, orderId))
    ) {
      throw new ConflictException({
        code: WARRANTY_CLAIM_ERROR_CODES.BILLED,
        message: 'The work of this claim is billed. The decision stays.',
      });
    }
  }

  /** An internal-only order is billed by closing it, without any invoice. */
  private async closedWithoutInvoice(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
  ): Promise<boolean> {
    const order = await tx.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { status: true },
    });
    if (order?.status !== WorkshopOrderStatus.INVOICED) return false;
    const invoice = await tx.invoice.findFirst({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
      select: { id: true },
    });
    return invoice === null;
  }

  private async lockOrderTasks(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
  ): Promise<void> {
    // eslint-disable-next-line no-restricted-syntax -- the task-first lock that invoice creation and issue take.
    await tx.$queryRaw`
      SELECT id
      FROM workshop_tasks
      WHERE tenant_id = ${tenantId}
        AND workshop_order_id = ${orderId}
      ORDER BY id
      FOR UPDATE
    `;
  }
}

function assertRejected(claim: { status: WarrantyClaimStatus }): void {
  if (claim.status !== WarrantyClaimStatus.REJECTED) {
    throw new ConflictException({
      code: WARRANTY_CLAIM_ERROR_CODES.INVALID_TRANSITION,
      message: 'Only a rejected warranty claim can be filed again.',
    });
  }
}
