import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../../audit/audit.service.js';
import { runWithTransactionRetry } from '../../common/prisma/run-with-transaction-retry.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { LedgerService } from '../../inventory/ledger.service.js';
import { LocationService } from '../../inventory/location.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import type { ReturnSalesDeliveryDto } from './dto/return-sales-delivery.dto.js';
import type { SalesDeliveryDetailDto } from './dto/sales-delivery-detail.dto.js';
import { requireIdempotencyKey } from './sales-delivery-idempotency.js';
import {
  SALES_DELIVERY_DETAIL_SELECT,
  toSalesDeliveryDetail,
} from './sales-delivery-response.js';
import {
  bookDeliveryReturn,
  isReturnStored,
  type ReturnRequest,
} from './sales-delivery-return.js';

/**
 * AUT-4534: goods that come back before the collective invoice. Platform flag, customer setting and customer block are
 * not checked: a delivery must stay correctable.
 */
@Injectable()
export class SalesDeliveryReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
    private readonly locations: LocationService,
  ) {}

  async returnGoods(
    orderId: string,
    dto: ReturnSalesDeliveryDto,
    rawKey: string | undefined,
  ): Promise<SalesDeliveryDetailDto> {
    const idempotencyKey = requireIdempotencyKey(rawKey);
    const tenantId = await this.tenantContext.getTenantId();
    // Read before the transaction: inside it these reads would need a second connection.
    const actor = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const request: ReturnRequest = {
      tenantId,
      orderId,
      authorizedSiteIds: await this.siteContext.listAuthorizedSiteIds(),
      idempotencyKey,
      dto,
      actorId: actor.id,
    };

    return runWithTransactionRetry(() => this.attempt(request), {
      onExhausted: () =>
        new ConflictException({
          code: 'SALES_DELIVERY_RETURN_CONCURRENT',
          message:
            'Someone else is working on this order right now. Please try again.',
        }),
    });
  }

  /** The bins of the delivery's own site, which can differ from the active site of the user. */
  async returnBins(orderId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const delivery = await this.prisma.salesDelivery.findFirst({
      where: {
        tenant_id: tenantId,
        sales_order_id: orderId,
        site_id: { in: authorizedSiteIds },
      },
      select: { site_id: true },
    });
    if (!delivery) throw new NotFoundException('Delivery not found');
    return this.locations.findAllOfSite(delivery.site_id);
  }

  /** The key is looked up first, because a lost connection can hide a commit, and again after an error. */
  private async attempt(
    request: ReturnRequest,
  ): Promise<SalesDeliveryDetailDto> {
    if (!(await isReturnStored(this.prisma, request))) {
      try {
        await this.prisma.$transaction((tx) =>
          bookDeliveryReturn(
            tx,
            { audit: this.audit, ledger: this.ledger },
            request,
          ),
        );
      } catch (error) {
        if (!(await isReturnStored(this.prisma, request))) throw error;
      }
    }
    return this.loadDetail(request);
  }

  private async loadDetail({
    tenantId,
    orderId,
    authorizedSiteIds,
  }: ReturnRequest): Promise<SalesDeliveryDetailDto> {
    const delivery = await this.prisma.salesDelivery.findFirst({
      where: {
        tenant_id: tenantId,
        sales_order_id: orderId,
        site_id: { in: authorizedSiteIds },
      },
      select: {
        ...SALES_DELIVERY_DETAIL_SELECT,
        sales_order: { select: { status: true } },
      },
    });
    if (!delivery) throw new NotFoundException('Sales order not found');
    return toSalesDeliveryDetail(delivery, delivery.sales_order.status);
  }
}
