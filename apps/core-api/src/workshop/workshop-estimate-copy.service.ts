import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WorkshopEstimateStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { WorkshopEstimateQuoteService } from './workshop-estimate-quote.service.js';
import { WorkshopTaskService } from './workshop-task.service.js';
import { WorkshopIntakeService } from './workshop-intake.service.js';
import { WorkshopEstimateDiscardService } from './workshop-estimate-discard.service.js';
import { WORKSHOP_LINE_ITEM_ORDER } from './workshop-line-item-order.js';
import {
  resolveEstimateScope,
  scopedVersionWhere,
  type EstimateScope,
} from './workshop-estimate-scope.js';
import {
  buildCopyTasks,
  COPY_SOURCE_LINE_SELECT,
  netAfterDiscount,
  type CopyTask,
  type SnapshotCopyLine,
} from './workshop-estimate-copy.lines.js';
import { loadCurrentPrices } from './workshop-estimate-copy.prices.js';
import type {
  CopyWorkshopEstimateDto,
  CopyWorkshopEstimateResponseDto,
  WorkshopEstimatePriceChangeDto,
} from './dto/workshop-estimate-discard-copy.dto.js';
import type { WorkshopEstimateQuoteResponseDto } from './dto/create-workshop-estimate-quote.dto.js';

/** AUT-3893: "Für anderes Fahrzeug kopieren" — the positions go into a new estimate at today's prices. */
@Injectable()
export class WorkshopEstimateCopyService {
  private readonly logger = new Logger(WorkshopEstimateCopyService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(WorkshopEstimateQuoteService)
    private readonly quotes: WorkshopEstimateQuoteService,
    @Inject(WorkshopTaskService)
    private readonly tasks: WorkshopTaskService,
    @Inject(WorkshopEstimateDiscardService)
    private readonly discards: WorkshopEstimateDiscardService,
    @Inject(WorkshopIntakeService)
    private readonly intake: WorkshopIntakeService,
  ) {}

  async copy(
    versionId: string,
    dto: CopyWorkshopEstimateDto,
  ): Promise<CopyWorkshopEstimateResponseDto> {
    const scope = await this.resolveScope();
    const copyTasks = await this.loadCopyTasks(
      scope,
      versionId,
      dto.customerId,
    );
    await this.assertTargetFree(scope, dto);
    const quote = await this.quotes.create(dto);
    const priceChanges: WorkshopEstimatePriceChangeDto[] = [];
    const taskIds: string[] = [];
    try {
      for (const task of copyTasks) {
        const created = await this.tasks.createTask(quote.orderId, {
          title: task.title,
        });
        taskIds.push(created.id);
        priceChanges.push(
          ...(await this.writeLines(scope, quote.orderId, created.id, task)),
        );
      }
    } catch (error) {
      await this.undoCopy(quote, taskIds);
      throw error;
    }
    return { ...quote, priceChanges };
  }

  /**
   * A refused line write leaves no draft behind: a new order is cancelled (which also returns reserved parts),
   * an order that was already open only loses the copied tasks.
   */
  private async undoCopy(
    quote: WorkshopEstimateQuoteResponseDto,
    taskIds: string[],
  ): Promise<void> {
    try {
      if (quote.estimateCreated) await this.discards.discard(quote.versionId);
      if (!quote.reused) {
        await this.intake.cancelOrder(quote.orderId);
        return;
      }
      for (const taskId of taskIds) {
        await this.tasks.deleteTask(quote.orderId, taskId);
      }
    } catch (error) {
      // The reason the copy failed is what the advisor needs to see.
      this.logger.error(
        `Failed to clean up the refused copy on order ${quote.orderId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async loadCopyTasks(
    scope: EstimateScope,
    versionId: string,
    customerId: string,
  ): Promise<CopyTask[]> {
    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: scopedVersionWhere(versionId, scope),
      select: {
        status: true,
        snapshot: true,
        estimate: { select: { workshop_order_id: true } },
      },
    });
    if (!version) {
      throw new NotFoundException('Workshop estimate version not found');
    }
    const tasks = await this.prisma.workshopTask.findMany({
      where: {
        tenant_id: scope.tenantId,
        workshop_order_id: version.estimate.workshop_order_id,
      },
      orderBy: { sequence: 'asc' },
      select: {
        title: true,
        cost_bearer: true,
        line_items: {
          orderBy: WORKSHOP_LINE_ITEM_ORDER,
          select: COPY_SOURCE_LINE_SELECT,
        },
      },
    });
    const prices = await loadCurrentPrices(
      this.prisma,
      scope,
      customerId,
      tasks,
    );
    const copyTasks = buildCopyTasks(
      tasks,
      version.status === WorkshopEstimateStatus.DRAFT
        ? null
        : snapshotLinesOf(version.snapshot),
      prices,
    );
    if (copyTasks.length === 0) {
      throw new ConflictException({
        code: 'ESTIMATE_COPY_NO_LINES',
        message: 'This estimate has no positions to copy.',
      });
    }
    return copyTasks;
  }

  /** Copied lines never land next to work that is already on an order. */
  private async assertTargetFree(
    scope: EstimateScope,
    dto: CopyWorkshopEstimateDto,
  ): Promise<void> {
    const { target, orderNumber } = await this.quotes.target(dto);
    const hasWork =
      target === 'OPEN_ORDER' &&
      (await this.prisma.workshopTask.findFirst({
        where: {
          tenant_id: scope.tenantId,
          workshop_order: { order_number: orderNumber, site_id: scope.siteId },
        },
        select: { id: true },
      })) !== null;
    if (target === 'EXISTING_ESTIMATE' || hasWork) {
      throw new ConflictException({
        code: 'ESTIMATE_COPY_TARGET_IN_USE',
        message:
          'The open order of this vehicle already has work or an estimate.',
      });
    }
  }

  private async writeLines(
    scope: EstimateScope,
    orderId: string,
    taskId: string,
    task: CopyTask,
  ): Promise<WorkshopEstimatePriceChangeDto[]> {
    await this.tasks.replaceTaskLineItems(orderId, taskId, {
      expectedLineItemsVersion: 0,
      items: task.lines.map((line) => line.item),
    });
    const written = await this.prisma.workshopTaskLineItem.findMany({
      where: {
        tenant_id: scope.tenantId,
        workshop_task_id: taskId,
        linked_line_id: null,
      },
      orderBy: WORKSHOP_LINE_ITEM_ORDER,
      select: { unit_price: true, line_discount_value: true },
    });
    return task.lines.flatMap((line, index) => {
      const row = written[index];
      if (!row) return [];
      const price = netAfterDiscount(row.unit_price, row.line_discount_value);
      return price.equals(line.previous)
        ? []
        : [
            {
              description: line.item.description,
              previousUnitPrice: line.previous.toFixed(2),
              unitPrice: price.toFixed(2),
            },
          ];
    });
  }

  private resolveScope(): Promise<EstimateScope> {
    return resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
  }
}

function snapshotLinesOf(
  snapshot: Prisma.JsonValue,
): SnapshotCopyLine[] | null {
  const lines = (snapshot as { lines?: SnapshotCopyLine[] } | null)?.lines;
  return lines ?? null;
}
