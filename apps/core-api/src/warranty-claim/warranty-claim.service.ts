import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  WarrantyClaimStatus,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { VehicleDocumentStorage } from '../vehicle-document/vehicle-document.storage.js';
import type {
  CreateWarrantyClaimDto,
  ListWarrantyClaimsQueryDto,
  UpdateWarrantyClaimDto,
} from './dto/warranty-claim.dto.js';
import {
  toWarrantyClaimResponse,
  type WarrantyClaimResponse,
  type WarrantyClaimRow,
} from './warranty-claim.mapper.js';
import {
  findWarrantyAuditActorId,
  removeStoredClaimFiles,
} from './warranty-claim.db.js';
import {
  WARRANTY_CLAIM_ERROR_CODES,
  assertWarrantyClaimAccess,
  assertWarrantyClaimDecisionDate,
  assertWarrantyClaimDeletable,
  assertWarrantyClaimSubmittable,
  assertWarrantyClaimTransition,
  computeLineNetAmount,
  decisionOutcomeData,
  diffWarrantyClaimSnapshots,
  isWarrantyClaimContentEditable,
  normalizeWarrantyClaimText,
  parseWarrantyClaimDay,
} from './warranty-claim.rules.js';
import { WarrantyClaimFieldsService } from './warranty-claim-fields.service.js';
import { nextClaimFields } from './warranty-claim.update.js';

const WARRANTY_CLAIM_ENTITY_TYPE = 'WarrantyClaim';
const WARRANTY_CLAIM_AUDIT_SOURCE = 'API';

/** AUT-4582: where a claim that was copied from an approval request comes from. */
export interface WarrantyClaimOrigin {
  approvalRequestId: string;
  externalReference: string | null;
}

/** Database access for reads and the audit lookup. Both the base client and a transaction satisfy it. */
type WarrantyClaimDb = Pick<
  Prisma.TransactionClient,
  'user' | 'workshopTaskLineItem' | 'warrantyClaim' | 'warrantyClaimLine'
>;

function claimInclude(tenantId: string) {
  return {
    lines: {
      where: { tenant_id: tenantId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    },
    // AUT-4228: the claim links to the invoices that carry it.
    invoice_items: {
      where: { tenant_id: tenantId },
      select: {
        invoice: {
          select: {
            id: true,
            invoice_number: true,
            draft_number: true,
            status: true,
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    },
  } satisfies Prisma.WarrantyClaimInclude;
}

/** AUT-4228: the audit trail keeps the claim itself, not the invoices that name it. */
function toClaimAuditState(row: WarrantyClaimRow) {
  return toWarrantyClaimResponse({ ...row, invoice_items: undefined });
}

function toDecimalOrNull(value: number | null): Prisma.Decimal | null {
  return value === null ? null : new Prisma.Decimal(value);
}

function sameDecimal(
  a: Prisma.Decimal | null,
  b: Prisma.Decimal | null,
): boolean {
  if (a === null || b === null) return a === b;
  return a.equals(b);
}

function sameDay(a: Date | null, b: Date | null): boolean {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

/** An absent day keeps the stored one, an explicit null clears it. */
function nextDay(
  requested: string | null | undefined,
  current: Date | null,
): Date | null {
  if (requested === undefined) return current;
  return requested === null ? null : parseWarrantyClaimDay(requested);
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/**
 * Row-locks the claim until the transaction ends. Only a lock, so a save that changes nothing
 * leaves updatedAt alone.
 */
export async function lockClaimRow(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  claimId: string,
): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- row lock on the claim; a write here would bump updatedAt on every save.
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM warranty_claims
    WHERE id = ${claimId}
      AND tenant_id = ${tenantId}
      AND workshop_order_id = ${orderId}
    FOR UPDATE
  `;
  if (locked.length !== 1) {
    throw new NotFoundException(`Warranty claim ${claimId} not found`);
  }
}

/**
 * Garantie/Kulanz claim file on a workshop order (AUT-464). Internal record only: the claim is
 * filed with the OEM outside this system. Access is limited to owners, admins and the advisor
 * (tenant role SALES); every write is audit-logged in the same transaction as the change.
 */
@Injectable()
export class WarrantyClaimService {
  private readonly logger = new Logger(WarrantyClaimService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly auditService: AuditService,
    private readonly claimFields: WarrantyClaimFieldsService,
    private readonly documentStorage: VehicleDocumentStorage,
  ) {}

  async list(
    orderId: string,
    query: ListWarrantyClaimsQueryDto,
  ): Promise<{ data: WarrantyClaimResponse[]; meta: { total: number } }> {
    const { tenantId, siteId } = await this.resolveScope();
    await this.findOrderInSite(tenantId, siteId, orderId);

    const statuses = query.status ?? [];
    const rows = await this.prisma.warrantyClaim.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        ...(statuses.length > 0 ? { status: { in: statuses } } : {}),
      },
      include: claimInclude(tenantId),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    const data = rows.map((row) => toWarrantyClaimResponse(row));
    return { data, meta: { total: data.length } };
  }

  async get(orderId: string, claimId: string): Promise<WarrantyClaimResponse> {
    const { tenantId, siteId } = await this.resolveScope();
    await this.findOrderInSite(tenantId, siteId, orderId);
    return toWarrantyClaimResponse(
      await this.loadClaimRow(this.prisma, tenantId, orderId, claimId),
    );
  }

  async create(
    orderId: string,
    dto: CreateWarrantyClaimDto,
    origin?: WarrantyClaimOrigin,
  ): Promise<WarrantyClaimResponse> {
    const { tenantId, siteId } = await this.resolveScope();
    const order = await this.findOrderInSite(tenantId, siteId, orderId);
    if (order.status === WorkshopOrderStatus.SCHEDULED) {
      throw new UnprocessableEntityException({
        code: WARRANTY_CLAIM_ERROR_CODES.ORDER_NOT_CHECKED_IN,
        message:
          'Warranty claims can be filed once the order has been checked in.',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const actorUserId = await findWarrantyAuditActorId(
        tx,
        this.tenantContext,
        tenantId,
      );
      const created = await tx.warrantyClaim.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          type: dto.type,
          status: WarrantyClaimStatus.DRAFT,
          complaint: normalizeWarrantyClaimText(dto.complaint ?? null),
          cause_correction: normalizeWarrantyClaimText(
            dto.causeCorrection ?? null,
          ),
          claimed_amount_net: toDecimalOrNull(dto.claimedAmountNet ?? null),
          ...(origin
            ? {
                approval_request_id: origin.approvalRequestId,
                external_reference: origin.externalReference,
              }
            : {}),
        },
        select: { id: true },
      });

      if (dto.lineItemIds !== undefined) {
        await this.syncClaimLines(
          tx,
          tenantId,
          orderId,
          created.id,
          dto.lineItemIds,
        );
      }

      const row = await this.loadClaimRow(tx, tenantId, orderId, created.id);
      await this.auditService.recordTenantMutation(
        {
          entityType: WARRANTY_CLAIM_ENTITY_TYPE,
          entityId: created.id,
          action: AuditLogAction.CREATE,
          actorUserId,
          source: WARRANTY_CLAIM_AUDIT_SOURCE,
          after: toClaimAuditState(row),
        },
        tx,
      );
      return toWarrantyClaimResponse(row);
    });
  }

  async update(
    orderId: string,
    claimId: string,
    dto: UpdateWarrantyClaimDto,
  ): Promise<WarrantyClaimResponse> {
    const { tenantId, siteId } = await this.resolveScope();
    await this.findOrderInSite(tenantId, siteId, orderId);

    return this.prisma.$transaction(async (tx) => {
      // Lock first, then read: a concurrent save of the same claim waits here and then reads its result.
      await lockClaimRow(tx, tenantId, orderId, claimId);
      const current = await this.loadClaimRow(tx, tenantId, orderId, claimId);
      const before = toClaimAuditState(current);

      // Resolve every requested value up front, so the rules run before anything is written.
      const next = {
        type: dto.type ?? current.type,
        status: dto.status ?? current.status,
        complaint:
          dto.complaint !== undefined
            ? normalizeWarrantyClaimText(dto.complaint)
            : current.complaint,
        causeCorrection:
          dto.causeCorrection !== undefined
            ? normalizeWarrantyClaimText(dto.causeCorrection)
            : current.cause_correction,
        claimedAmountNet:
          dto.claimedAmountNet !== undefined
            ? toDecimalOrNull(dto.claimedAmountNet)
            : current.claimed_amount_net,
        externalReference:
          dto.externalReference !== undefined
            ? normalizeWarrantyClaimText(dto.externalReference)
            : current.external_reference,
        decisionNote:
          dto.decisionNote !== undefined
            ? normalizeWarrantyClaimText(dto.decisionNote)
            : current.decision_note,
        decisionDate: nextDay(dto.decisionDate, current.decision_date),
        submitByDate: nextDay(dto.submitByDate, current.submit_by_date),
        followUpDate: nextDay(dto.followUpDate, current.follow_up_date),
      };
      const currentLineIds = current.lines.map(
        (line) => line.workshop_task_line_item_id,
      );
      const requestedLineIds =
        dto.lineItemIds !== undefined
          ? [...new Set(dto.lineItemIds)]
          : undefined;
      const linesChanged =
        requestedLineIds !== undefined &&
        !sameIds(requestedLineIds, currentLineIds);
      const effectiveLineIds = requestedLineIds ?? currentLineIds;

      const fields = await nextClaimFields(
        tx,
        { tenantId, siteId },
        current,
        dto,
        linesChanged,
      );
      const contentChanged =
        next.type !== current.type ||
        next.complaint !== current.complaint ||
        next.causeCorrection !== current.cause_correction ||
        !sameDecimal(next.claimedAmountNet, current.claimed_amount_net) ||
        fields.contentChanged;
      const metadataChanged =
        next.externalReference !== current.external_reference ||
        next.decisionNote !== current.decision_note ||
        !sameDay(next.decisionDate, current.decision_date) ||
        !sameDay(next.submitByDate, current.submit_by_date) ||
        !sameDay(next.followUpDate, current.follow_up_date);
      const statusChanged = next.status !== current.status;
      const submitting =
        statusChanged &&
        next.status === WarrantyClaimStatus.SUBMITTED_EXTERNALLY;

      if (
        current.status === WarrantyClaimStatus.CLOSED &&
        (contentChanged || metadataChanged || statusChanged)
      ) {
        throw new ConflictException({
          code: WARRANTY_CLAIM_ERROR_CODES.CLOSED,
          message: 'A closed warranty claim is read-only.',
        });
      }
      if (contentChanged && !isWarrantyClaimContentEditable(current.status)) {
        throw new ConflictException({
          code: WARRANTY_CLAIM_ERROR_CODES.LOCKED,
          message:
            'The claim content is locked after submission. Only the external reference, the decision and the deadline days can still change.',
        });
      }

      if (statusChanged) {
        assertWarrantyClaimTransition(current.status, next.status);
        if (next.status === WarrantyClaimStatus.SUBMITTED_EXTERNALLY) {
          assertWarrantyClaimSubmittable({
            complaint: next.complaint,
            claimedAmountNet: next.claimedAmountNet,
            lineCount: effectiveLineIds.length,
          });
          await this.assertNoCancelledLines(tx, tenantId, effectiveLineIds);
        }
      }
      assertWarrantyClaimDecisionDate(next.status, next.decisionDate);

      const actorUserId = await findWarrantyAuditActorId(
        tx,
        this.tenantContext,
        tenantId,
      );

      // A save that changes nothing writes nothing, so updatedAt and the list date stay as they were.
      if (contentChanged || metadataChanged || statusChanged) {
        // Guarded write: fails if the status moved after the lock was taken. Field values are the
        // fresh values read above, so no concurrent save can be reverted by this one.
        const now = new Date();
        const result = await tx.warrantyClaim.updateMany({
          where: {
            id: claimId,
            tenant_id: tenantId,
            workshop_order_id: orderId,
            status: current.status,
          },
          data: {
            type: next.type,
            status: next.status,
            complaint: next.complaint,
            cause_correction: next.causeCorrection,
            claimed_amount_net: next.claimedAmountNet,
            external_reference: next.externalReference,
            decision_note: next.decisionNote,
            decision_date: next.decisionDate,
            submit_by_date: next.submitByDate,
            follow_up_date: next.followUpDate,
            ...(statusChanged ? decisionOutcomeData(next.status) : {}),
            ...(submitting ? { submitted_at: now } : {}),
            ...(statusChanged && next.status === WarrantyClaimStatus.CLOSED
              ? { closed_at: now }
              : {}),
          },
        });
        // Defensive: the claim row lock above keeps the status fixed until this write, so this only fires if that
        // lock is ever removed. It stays so a lost update cannot pass silently.
        if (result.count !== 1) {
          throw new ConflictException({
            code: WARRANTY_CLAIM_ERROR_CODES.STATE_CHANGED,
            message:
              'The warranty claim changed while you were editing. Reload it and try again.',
          });
        }
      }

      if (requestedLineIds !== undefined && linesChanged) {
        await this.syncClaimLines(
          tx,
          tenantId,
          orderId,
          claimId,
          requestedLineIds,
        );
      }

      await this.claimFields.save(tx, {
        tenantId,
        orderId,
        claimId,
        dto,
        data: fields.data,
        submitting,
      });

      const row = await this.loadClaimRow(tx, tenantId, orderId, claimId);
      const after = toClaimAuditState(row);
      const diff = diffWarrantyClaimSnapshots(before, after);
      if (Object.keys(diff).length > 0) {
        await this.auditService.recordTenantMutation(
          {
            entityType: WARRANTY_CLAIM_ENTITY_TYPE,
            entityId: claimId,
            action: AuditLogAction.UPDATE,
            actorUserId,
            source: WARRANTY_CLAIM_AUDIT_SOURCE,
            before,
            after,
            diff,
          },
          tx,
        );
      }
      return toWarrantyClaimResponse(row);
    });
  }

  /** Deletes a never submitted draft. Its lines cascade; the removal stays in the audit log. */
  async delete(orderId: string, claimId: string): Promise<void> {
    const { tenantId, siteId } = await this.resolveScope();
    await this.findOrderInSite(tenantId, siteId, orderId);

    const files = await this.prisma.$transaction(async (tx) => {
      // The row lock also holds back a concurrent task or invoice that wants to point at this claim.
      await lockClaimRow(tx, tenantId, orderId, claimId);
      const current = await this.loadClaimRow(tx, tenantId, orderId, claimId);
      assertWarrantyClaimDeletable(current);
      await this.assertClaimUnreferenced(tx, tenantId, claimId);

      const actorUserId = await findWarrantyAuditActorId(
        tx,
        this.tenantContext,
        tenantId,
      );
      // The rows cascade with the claim; their objects are removed once that is committed.
      const documents = await tx.warrantyClaimDocument.findMany({
        where: { tenant_id: tenantId, warranty_claim_id: claimId },
        select: { storage_bucket: true, storage_key: true },
      });
      await tx.warrantyClaim.deleteMany({
        where: { id: claimId, tenant_id: tenantId, workshop_order_id: orderId },
      });
      await this.auditService.recordTenantMutation(
        {
          entityType: WARRANTY_CLAIM_ENTITY_TYPE,
          entityId: claimId,
          action: AuditLogAction.DELETE,
          actorUserId,
          source: WARRANTY_CLAIM_AUDIT_SOURCE,
          before: toClaimAuditState(current),
        },
        tx,
      );
      return documents;
    });
    await removeStoredClaimFiles(this.documentStorage, files, this.logger);
  }

  /** A claim that pays for a task or sits on an invoice cannot go away. */
  private async assertClaimUnreferenced(
    tx: Prisma.TransactionClient,
    tenantId: string,
    claimId: string,
  ): Promise<void> {
    const where = { tenant_id: tenantId, warranty_claim_id: claimId };
    const task = await tx.workshopTask.findFirst({
      where,
      select: { id: true },
    });
    const invoice = await tx.invoice.findFirst({ where, select: { id: true } });
    const invoiceLine = await tx.invoiceItem.findFirst({
      where,
      select: { id: true },
    });
    if (task || invoice || invoiceLine) {
      throw new ConflictException({
        code: WARRANTY_CLAIM_ERROR_CODES.IN_USE,
        message:
          'The claim is assigned to a task or an invoice. Remove that assignment first.',
      });
    }
  }

  /** Scope for every claim call: an advisor or admin with an active site. */
  private async resolveScope(): Promise<{ tenantId: string; siteId: string }> {
    assertWarrantyClaimAccess(this.tenantContext);
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    return { tenantId, siteId };
  }

  /** Claims hang off a site-owned order, so the order is always resolved through the active site. */
  private async findOrderInSite(
    tenantId: string,
    siteId: string,
    orderId: string,
  ): Promise<{ id: string; status: WorkshopOrderStatus }> {
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { id: true, status: true },
    });
    if (!order) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    return order;
  }

  private async loadClaimRow(
    db: WarrantyClaimDb,
    tenantId: string,
    orderId: string,
    claimId: string,
  ): Promise<WarrantyClaimRow> {
    const row = await db.warrantyClaim.findFirst({
      where: { id: claimId, tenant_id: tenantId, workshop_order_id: orderId },
      include: claimInclude(tenantId),
    });
    if (!row) {
      throw new NotFoundException(`Warranty claim ${claimId} not found`);
    }
    return row;
  }

  /** Cancelled part lines cannot be claimed or submitted. */
  private async assertNoCancelledLines(
    db: WarrantyClaimDb,
    tenantId: string,
    lineItemIds: string[],
  ): Promise<void> {
    if (lineItemIds.length === 0) return;
    const cancelled = await db.workshopTaskLineItem.findFirst({
      where: {
        id: { in: lineItemIds },
        tenant_id: tenantId,
        part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
      },
      select: { id: true },
    });
    if (cancelled) {
      throw new UnprocessableEntityException({
        code: WARRANTY_CLAIM_ERROR_CODES.LINE_CANCELLED,
        message:
          'Cancelled part lines cannot be claimed. Remove them from the claim first.',
      });
    }
  }

  /**
   * Brings the claim's lines in line with the requested set. Lines that stay keep their snapshot,
   * removed lines are deleted, and added lines are validated, row-locked and snapshotted.
   */
  private async syncClaimLines(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
    claimId: string,
    lineItemIds: string[],
  ): Promise<void> {
    const requested = [...new Set(lineItemIds)];
    const existing = await tx.warrantyClaimLine.findMany({
      where: { tenant_id: tenantId, warranty_claim_id: claimId },
      select: { workshop_task_line_item_id: true },
    });
    const existingIds = existing.map((line) => line.workshop_task_line_item_id);
    const removedIds = existingIds.filter((id) => !requested.includes(id));
    const addedIds = requested.filter((id) => !existingIds.includes(id));

    if (removedIds.length > 0) {
      await tx.warrantyClaimLine.deleteMany({
        where: {
          tenant_id: tenantId,
          warranty_claim_id: claimId,
          workshop_task_line_item_id: { in: removedIds },
        },
      });
    }
    if (addedIds.length === 0) return;

    await this.lockLineItems(tx, tenantId, addedIds);

    const lineItems = await tx.workshopTaskLineItem.findMany({
      where: {
        id: { in: addedIds },
        tenant_id: tenantId,
        workshop_task: { tenant_id: tenantId, workshop_order_id: orderId },
      },
      select: {
        id: true,
        type: true,
        item_no: true,
        description: true,
        quantity: true,
        unit_price: true,
        line_discount_type: true,
        line_discount_value: true,
        part_execution_status: true,
      },
    });
    if (lineItems.length !== addedIds.length) {
      throw new UnprocessableEntityException({
        code: WARRANTY_CLAIM_ERROR_CODES.LINE_NOT_ON_ORDER,
        message:
          'Every affected line must be a labor or part line of this workshop order.',
      });
    }
    if (
      lineItems.some(
        (line) =>
          line.part_execution_status ===
          WorkshopPartLineExecutionStatus.CANCELLED,
      )
    ) {
      throw new UnprocessableEntityException({
        code: WARRANTY_CLAIM_ERROR_CODES.LINE_CANCELLED,
        message: 'Cancelled part lines cannot be claimed.',
      });
    }

    // Runs after the line lock, so it sees any claim that committed while this one waited.
    const claimedElsewhere = await tx.warrantyClaimLine.findFirst({
      where: {
        tenant_id: tenantId,
        workshop_task_line_item_id: { in: addedIds },
        warranty_claim: {
          tenant_id: tenantId,
          id: { not: claimId },
          status: { not: WarrantyClaimStatus.CLOSED },
        },
      },
      select: { workshop_task_line_item_id: true },
    });
    if (claimedElsewhere) {
      throw new ConflictException({
        code: WARRANTY_CLAIM_ERROR_CODES.LINE_ALREADY_CLAIMED,
        message:
          'A line can belong to one open warranty claim at a time. Close the other claim first.',
      });
    }

    await tx.warrantyClaimLine.createMany({
      data: lineItems.map((line) => ({
        tenant_id: tenantId,
        warranty_claim_id: claimId,
        workshop_task_line_item_id: line.id,
        line_type: line.type,
        item_no: line.item_no,
        description: line.description,
        quantity: line.quantity,
        unit_price: line.unit_price,
        net_amount: computeLineNetAmount(
          line.quantity,
          line.unit_price,
          line.line_discount_value,
          line.line_discount_type,
        ),
      })),
    });
  }

  /**
   * Row-locks the order lines being attached, in id order. Two claims saved at the same time then
   * cannot both pass the one-open-claim check: the second waits until the first commits.
   */
  private async lockLineItems(
    tx: Prisma.TransactionClient,
    tenantId: string,
    lineItemIds: string[],
  ): Promise<void> {
    // eslint-disable-next-line no-restricted-syntax -- row lock on the lines being attached; the one-open-claim check that follows must see a concurrent claim's commit.
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM workshop_task_line_items
      WHERE tenant_id = ${tenantId}
        AND id IN (${Prisma.join(lineItemIds)})
      ORDER BY id
      FOR UPDATE
    `;
  }
}
