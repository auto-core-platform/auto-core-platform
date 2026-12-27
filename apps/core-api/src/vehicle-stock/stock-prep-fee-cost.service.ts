import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WorkshopOrderPurpose } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { assertOrderEditable } from '../workshop/workshop-order.helpers.js';
import { feeLinesWithoutCost } from './stock-prep-cost.js';
import type {
  SaveStockPrepFeeCostsDto,
  StockPrepFeeCostListDto,
} from './dto/stock-prep-fee-cost.dto.js';

/** The cost of the fee lines of a preparation order, asked for before it is finished (AUT-4682). */
@Injectable()
export class StockPrepFeeCostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async list(orderId: string): Promise<StockPrepFeeCostListDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const lines = await this.missingLines(this.prisma, tenantId, orderId);
    return {
      lines: lines.map((line) => ({
        lineId: line.id,
        description: line.description,
      })),
    };
  }

  /** Stores the cost on lines that still lack one; a line that is not among them is refused. */
  async save(
    orderId: string,
    dto: SaveStockPrepFeeCostsDto,
  ): Promise<StockPrepFeeCostListDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.prisma.$transaction(async (tx) => {
      const missing = await this.missingLines(tx, tenantId, orderId);
      const open = new Set(missing.map((line) => line.id));
      for (const entry of dto.lines) {
        if (!open.has(entry.lineId)) {
          throw new NotFoundException({
            code: 'VEHICLE_STOCK_PREP_FEE_LINE_NOT_FOUND',
            message: `Fee line ${entry.lineId} not found`,
          });
        }
        await tx.workshopTaskLineItem.updateMany({
          where: { id: entry.lineId, tenant_id: tenantId },
          data: { stock_prep_cost: new Prisma.Decimal(entry.cost) },
        });
      }
    });
    return this.list(orderId);
  }

  private async missingLines(
    db: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
  ) {
    const siteId = await this.siteContext.getSiteId();
    const order = await db.workshopOrder.findFirst({
      where: {
        id: orderId,
        tenant_id: tenantId,
        site_id: siteId,
        purpose: WorkshopOrderPurpose.STOCK_PREP,
      },
      select: {
        status: true,
        purpose: true,
        tasks: {
          orderBy: { sequence: 'asc' },
          select: {
            line_items: {
              orderBy: { createdAt: 'asc' },
              include: { catalog_item: { select: { cost_price: true } } },
            },
          },
        },
      },
    });
    if (!order) {
      throw new NotFoundException({
        code: 'VEHICLE_STOCK_PREP_ORDER_NOT_FOUND',
        message: `Workshop order ${orderId} not found`,
      });
    }
    assertOrderEditable(order);
    return feeLinesWithoutCost(order.tasks.flatMap((task) => task.line_items));
  }
}
