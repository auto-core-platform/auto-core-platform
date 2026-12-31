import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../../audit/audit.service.js';
import { runWithTransactionRetry } from '../../common/prisma/run-with-transaction-retry.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { parseIdempotencyKey } from '../../customer/customer-create-idempotency.service.js';
import { AtpService } from '../../inventory/atp.service.js';
import { InventoryValuationService } from '../../inventory/inventory-valuation.service.js';
import { StockMoveService } from '../../inventory/stock-move.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import type { HandOverSalesOrderDto } from './dto/hand-over-sales-order.dto.js';
import type { SalesDeliveryResponseDto } from './dto/sales-delivery-response.dto.js';
import {
  handOverSalesOrder,
  type HandoverRequest,
} from './sales-delivery-handover.js';
import {
  SALES_DELIVERY_SELECT,
  toSalesDeliveryResponse,
} from './sales-delivery-response.js';

function requireIdempotencyKey(rawKey: string | undefined): string {
  if (!rawKey?.trim()) {
    throw new BadRequestException({
      code: 'IDEMPOTENCY_KEY_REQUIRED',
      message: 'Idempotency-Key header is required.',
    });
  }
  return parseIdempotencyKey(rawKey);
}

/** AUT-4530: counter handover with a delivery note; the collective invoice bills it later. */
@Injectable()
export class SalesDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly audit: AuditService,
    private readonly atp: AtpService,
    private readonly valuation: InventoryValuationService,
    private readonly stockMoves: StockMoveService,
  ) {}

  async handOver(
    orderId: string,
    dto: HandOverSalesOrderDto,
    rawKey: string | undefined,
  ): Promise<SalesDeliveryResponseDto> {
    const idempotencyKey = requireIdempotencyKey(rawKey);
    const tenantId = await this.tenantContext.getTenantId();
    // Read before the transaction: inside it these reads would need a second connection.
    const actor = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const authUser = this.tenantContext.getAuthenticatedUser();
    const request: HandoverRequest = {
      tenantId,
      orderId,
      authorizedSiteIds: await this.siteContext.listAuthorizedSiteIds(),
      idempotencyKey,
      dto,
      actorId: actor.id,
      authUser: { userId: authUser?.userId, role: authUser?.role },
    };

    return runWithTransactionRetry(() => this.attempt(request), {
      onExhausted: () =>
        new ConflictException({
          code: 'SALES_ORDER_HANDOVER_CONCURRENT',
          message:
            'Someone else is working on this order right now. Please try again.',
        }),
    });
  }

  /**
   * The key is looked up first, because a lost connection can hide a commit, and again after an error, because a
   * second click waits for the first one and then finds the order delivered.
   */
  private async attempt(
    request: HandoverRequest,
  ): Promise<SalesDeliveryResponseDto> {
    const stored = await this.replay(request);
    if (stored) return stored;
    try {
      const delivery = await this.prisma.$transaction((tx) =>
        handOverSalesOrder(
          tx,
          {
            audit: this.audit,
            atp: this.atp,
            valuation: this.valuation,
            stockMoves: this.stockMoves,
          },
          request,
        ),
      );
      return toSalesDeliveryResponse(delivery);
    } catch (error) {
      const booked = await this.replay(request);
      if (booked) return booked;
      throw error;
    }
  }

  /** The delivery this key has already created, if any. */
  private async replay({
    tenantId,
    orderId,
    authorizedSiteIds,
    idempotencyKey,
  }: HandoverRequest): Promise<SalesDeliveryResponseDto | null> {
    // site-scope-exempt: a key is unique in the tenant; the site is checked below (AUT-4530)
    const delivery = await this.prisma.salesDelivery.findFirst({
      where: { tenant_id: tenantId, idempotency_key: idempotencyKey },
      select: { ...SALES_DELIVERY_SELECT, site_id: true },
    });
    if (!delivery) return null;
    if (delivery.sales_order_id !== orderId) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: 'Idempotency-Key was already used for another sales order.',
      });
    }
    if (!authorizedSiteIds.includes(delivery.site_id)) {
      throw new NotFoundException('Sales order not found');
    }
    return toSalesDeliveryResponse(delivery);
  }
}
