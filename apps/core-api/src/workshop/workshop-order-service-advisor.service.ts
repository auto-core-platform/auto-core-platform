import { ConflictException, HttpException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  LONG_TRANSACTION,
  runWithTransactionRetry,
} from '../common/prisma/run-with-transaction-retry.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  BulkServiceAdvisorDto,
  BulkServiceAdvisorFailureDto,
  BulkServiceAdvisorResponseDto,
} from './dto/bulk-service-advisor.dto.js';
import { lockWorkshopOrderForUpdate } from './workshop-check-in-lock.helpers.js';
import { WORKSHOP_ORDER_FIELD_STALE_CODE } from './workshop-order-field-conflict.helpers.js';
import { assertOrderEditable } from './workshop-order.helpers.js';
import { assertServiceAdvisor } from './workshop-service-advisor.js';

const ORDER_SELECT = {
  id: true,
  order_number: true,
  status: true,
  purpose: true,
  service_advisor_id: true,
} satisfies Prisma.WorkshopOrderSelect;

type OrderRow = Prisma.WorkshopOrderGetPayload<{ select: typeof ORDER_SELECT }>;

type SiteScope = { tenantId: string; siteId: string };

/** Code of a locked order, null while it can be edited; every other error stops the whole request. */
function lockCode(order: OrderRow): string | null {
  try {
    assertOrderEditable(order);
    return null;
  } catch (error) {
    const response = error instanceof HttpException && error.getResponse();
    if (
      response &&
      typeof response === 'object' &&
      'code' in response &&
      typeof response.code === 'string'
    ) {
      return response.code;
    }
    throw error;
  }
}

/** Gives several orders of the active site to another service adviser (AUT-4906). */
@Injectable()
export class WorkshopOrderServiceAdvisorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async assign(
    dto: BulkServiceAdvisorDto,
  ): Promise<BulkServiceAdvisorResponseDto> {
    const scope = {
      tenantId: await this.tenantContext.getTenantId(),
      siteId: await this.siteContext.getSiteId(),
    };
    return runWithTransactionRetry(
      () =>
        this.prisma.$transaction(
          (tx) => this.assignInTx(tx, scope, dto),
          LONG_TRANSACTION,
        ),
      {
        onExhausted: () =>
          new ConflictException({
            code: WORKSHOP_ORDER_FIELD_STALE_CODE,
            message: 'The workshop orders were changed at the same time.',
          }),
      },
    );
  }

  private async assignInTx(
    tx: Prisma.TransactionClient,
    scope: SiteScope,
    dto: BulkServiceAdvisorDto,
  ): Promise<BulkServiceAdvisorResponseDto> {
    const { tenantId, siteId } = scope;
    await assertServiceAdvisor(tx, tenantId, dto.serviceAdvisorId);
    const orders = await this.loadLocked(
      tx,
      scope,
      dto.orders.map((order) => order.id),
    );
    const changedIds: string[] = [];
    const failed: BulkServiceAdvisorFailureDto[] = [];
    let unchanged = 0;
    for (const { id, expectedServiceAdvisorId } of dto.orders) {
      const order = orders.get(id);
      if (!order) {
        failed.push({
          orderId: id,
          orderNumber: null,
          code: 'WORKSHOP_ORDER_NOT_FOUND',
        });
        continue;
      }
      // First, so a repeated request finds its own result unchanged.
      if (order.service_advisor_id === dto.serviceAdvisorId) {
        unchanged += 1;
        continue;
      }
      const stale = order.service_advisor_id !== expectedServiceAdvisorId;
      const code =
        lockCode(order) ?? (stale ? WORKSHOP_ORDER_FIELD_STALE_CODE : null);
      if (code) {
        failed.push({ orderId: id, orderNumber: order.order_number, code });
      } else {
        changedIds.push(id);
      }
    }
    if (changedIds.length > 0) {
      await tx.workshopOrder.updateMany({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          id: { in: changedIds },
        },
        data: { service_advisor_id: dto.serviceAdvisorId },
      });
    }
    return { changed: changedIds.length, unchanged, failed };
  }

  /** Locks the orders of the site in id order, so two handovers never wait for each other, and reads them again. */
  private async loadLocked(
    tx: Prisma.TransactionClient,
    { tenantId, siteId }: SiteScope,
    orderIds: string[],
  ): Promise<Map<string, OrderRow>> {
    const found = await tx.workshopOrder.findMany({
      where: { tenant_id: tenantId, site_id: siteId, id: { in: orderIds } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const { id } of found) {
      await lockWorkshopOrderForUpdate(tx, tenantId, id);
    }
    const orders = await tx.workshopOrder.findMany({
      where: { tenant_id: tenantId, site_id: siteId, id: { in: orderIds } },
      select: ORDER_SELECT,
    });
    return new Map(orders.map((order) => [order.id, order]));
  }
}
