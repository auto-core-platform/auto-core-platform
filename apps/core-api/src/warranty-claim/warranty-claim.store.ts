import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  type WorkshopOrderStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  toWarrantyClaimResponse,
  type WarrantyClaimRow,
} from './warranty-claim.mapper.js';
import { assertWarrantyClaimAccess } from './warranty-claim.rules.js';

const WARRANTY_CLAIM_ENTITY_TYPE = 'WarrantyClaim';
const WARRANTY_CLAIM_AUDIT_SOURCE = 'API';

/** Database access for reads and the audit lookup. Both the base client and a transaction satisfy it. */
export type WarrantyClaimDb = Pick<
  Prisma.TransactionClient,
  'user' | 'workshopTaskLineItem' | 'warrantyClaim' | 'warrantyClaimLine'
>;

export function claimInclude(tenantId: string) {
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
export function toClaimAuditState(row: WarrantyClaimRow) {
  return toWarrantyClaimResponse({ ...row, invoice_items: undefined });
}

type ClaimAuditEntry = {
  entityId: string;
  action: AuditLogAction;
  actorUserId: string | undefined;
  before?: ReturnType<typeof toClaimAuditState>;
  after?: ReturnType<typeof toClaimAuditState>;
  diff?: Record<string, { from: unknown; to: unknown }>;
};

/** What every claim write needs: the caller's scope, the locked claim row and its audit entry. */
@Injectable()
export class WarrantyClaimStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly auditService: AuditService,
  ) {}

  /** Scope for every claim call: an advisor or admin with an active site. */
  async resolveScope(): Promise<{ tenantId: string; siteId: string }> {
    assertWarrantyClaimAccess(this.tenantContext);
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    return { tenantId, siteId };
  }

  /** Claims hang off a site-owned order, so the order is always resolved through the active site. */
  async findOrderInSite(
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

  async loadClaimRow(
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

  /**
   * Row-locks the claim until the transaction ends. Only a lock, so a save that changes nothing
   * leaves updatedAt alone.
   */
  async lockClaimRow(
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

  async findAuditActorId(
    db: WarrantyClaimDb,
    tenantId: string,
  ): Promise<string | undefined> {
    const authUser = this.tenantContext.getAuthenticatedUser();
    if (!authUser?.userId) return undefined;
    const actor = await db.user.findFirst({
      where: { firebaseUid: authUser.userId, active_tenant_id: tenantId },
      select: { id: true },
    });
    return actor?.id;
  }

  async audit(
    tx: Prisma.TransactionClient,
    entry: ClaimAuditEntry,
  ): Promise<void> {
    await this.auditService.recordTenantMutation(
      {
        entityType: WARRANTY_CLAIM_ENTITY_TYPE,
        source: WARRANTY_CLAIM_AUDIT_SOURCE,
        ...entry,
      },
      tx,
    );
  }
}
