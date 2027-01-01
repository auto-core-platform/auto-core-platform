import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WorkshopOrderStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertWorkshopCreditAcknowledged,
  CREDIT_LIMIT_OPEN_STATUSES,
  loadWorkshopCreditExcess,
  type WorkshopCreditExcess,
} from './workshop-credit-limit.js';

/** AUT-4907: the credit limit warning of a workshop order, for the adviser. */
@Injectable()
export class WorkshopCreditLimitService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  /** The hint on a released order: added work went above a limit or above the confirmed amount. */
  async getCheck(orderId: string): Promise<{ payers: WorkshopCreditExcess[] }> {
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      const order = await this.findOrder(tx, tenantId, orderId);
      // A booked order too: its take-over is refused while it is still booked, and the dialog lists every payer.
      const asks =
        order.status === WorkshopOrderStatus.SCHEDULED ||
        CREDIT_LIMIT_OPEN_STATUSES.includes(order.status);
      const payers = asks
        ? await loadWorkshopCreditExcess(tx, tenantId, order.site_id, orderId)
        : [];
      return { payers };
    });
  }

  async confirm(orderId: string, reason: string) {
    const tenantId = await this.tenantContext.getTenantId();
    await this.prisma.$transaction(async (tx) => {
      const { site_id } = await this.findOrder(tx, tenantId, orderId);
      await assertWorkshopCreditAcknowledged({
        tx,
        tenantId,
        siteId: site_id,
        orderId,
        reason,
        firebaseUid: this.tenantContext.getAuthenticatedUser()?.userId,
        auditService: this.auditService,
      });
    });
    return this.getCheck(orderId);
  }

  private async findOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
  ) {
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const order = await tx.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: { in: siteIds } },
      select: { status: true, site_id: true },
    });
    if (!order?.site_id) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    return { status: order.status, site_id: order.site_id };
  }
}
