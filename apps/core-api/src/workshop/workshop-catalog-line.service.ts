import { orderPartPriceColumns } from './workshop-line-pricing.js';
import { hasUnitLockingActivity } from '../inventory/catalog-item-unit-lock.js';
import { resolveRevenueGroupId } from '../inventory/default-revenue-group.js';
import {
  assertOrderLineSumWithinCapAfterAdd,
  toCapAmounts,
} from './workshop-line-total-cap.js';
import {
  awToHours,
  DEFAULT_AW_MINUTES,
  resolveAwMinutes,
} from '../labor/labor-aw-hours.js';
import { AtpService } from '../inventory/atp.service.js';
import { catalogHitSkuHash } from './catalog-hit-sku.js';
import {
  lockReservationRows,
  lockWorkshopRows,
} from './workshop-task.helpers.js';
import { reserveNewPartLines } from './workshop-line-reservation.helpers.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { syncWorkshopEstimateOverrunAfterWrite } from './workshop-estimate-overrun-sync.js';
import { assertWorkshopTaskWriteRole } from './workshop-task-scope.js';
import { proposeCoreLines } from './workshop-core-lines.js';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { normalizeVehicleMakeAlias } from '../catalog/vehicle-make-alias.util.js';
import { verifyCatalogHitPayload } from '../catalog/catalog-hit-payload.js';
import { isRetryableTransactionError } from '../common/prisma/is-retryable-transaction-error.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AddWorkshopTaskLineFromCatalogDto } from './dto/add-workshop-task-line-from-catalog.dto.js';
import { assertNewLineNotBilled } from './workshop-billed-lines.js';

const MAX_CATALOG_LINE_TRANSACTION_ATTEMPTS = 2;

type CatalogLineRecord = {
  id: string;
  type: WorkshopLineItemType;
  item_no: string;
  description: string;
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  part_execution_status: WorkshopPartLineExecutionStatus | null;
  catalog_item_id: string | null;
  source_system: string | null;
  external_operation_code: string | null;
  fitment_notes: string | null;
  cost_price_est: Prisma.Decimal | null;
  oem_numbers: Prisma.JsonValue | null;
  labor_category_id: string | null;
  hourly_rate_snapshot: Prisma.Decimal | null;
  catalog_hit_jti: string | null;
  labor_operation_id: string | null;
  standard_aw: Prisma.Decimal | null;
  actual_hours: Prisma.Decimal | null;
  internal_cost_rate: Prisma.Decimal | null;
};

type CatalogItemRecord = {
  id: string;
  sku: string;
};

type WorkshopTaskForCatalogLine = {
  id: string;
  tenant_id: string;
  workshop_order_id: string;
  line_items_version: number;
  workshop_order: {
    status: WorkshopOrderStatus;
    purpose: WorkshopOrderPurpose;
    vehicle_id: string;
  };
};

@Injectable()
export class WorkshopCatalogLineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly atp: AtpService,
  ) {}

  async addLineFromCatalog(
    orderId: string,
    taskId: string,
    dto: AddWorkshopTaskLineFromCatalogDto,
  ) {
    assertWorkshopTaskWriteRole(
      this.tenantContext,
      'Adding task line items from catalog',
    );
    const result = await this.addLineFromCatalogWithoutSync(
      orderId,
      taskId,
      dto,
    );
    // The new line changes the estimate lines, so an overrun is recorded now (AUT-355).
    await syncWorkshopEstimateOverrunAfterWrite(
      this.prisma,
      this.siteContext,
      await this.tenantContext.getTenantId(),
      orderId,
    );
    return result;
  }

  private async addLineFromCatalogWithoutSync(
    orderId: string,
    taskId: string,
    dto: AddWorkshopTaskLineFromCatalogDto,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const claims = this.verifyToken(dto.hitToken);

    this.assertUrlBinding({ claims, tenantId, orderId, taskId });

    const add = async (
      attempt: number,
    ): Promise<{
      line: ReturnType<WorkshopCatalogLineService['mapLine']>;
      lineItemsVersion: number;
    }> => {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const task = await tx.workshopTask.findFirst({
              where: { id: taskId, tenant_id: tenantId },
              select: {
                id: true,
                tenant_id: true,
                workshop_order_id: true,
                line_items_version: true,
                workshop_order: {
                  select: {
                    status: true,
                    purpose: true,
                    vehicle_id: true,
                  },
                },
              },
            });

            if (!task) {
              throw new NotFoundException(
                `Workshop task ${taskId} was not found`,
              );
            }

            this.assertCurrentBinding(task, claims, orderId);
            this.assertOrderEditable(task.workshop_order);
            await this.lockTasksOfOrder(tx, tenantId, orderId);
            await this.lockEditableOrder(tx, tenantId, orderId);

            const existingLine = await tx.workshopTaskLineItem.findFirst({
              where: {
                tenant_id: tenantId,
                workshop_task_id: taskId,
                catalog_hit_jti: claims.jti,
              },
            });

            if (existingLine) {
              return {
                line: this.mapLine(existingLine),
                lineItemsVersion: task.line_items_version,
              };
            }

            const lineData =
              claims.concern === 'PARTS'
                ? await this.buildPartLine({
                    tx,
                    tenantId,
                    siteId,
                    orderId,
                    taskId,
                    claims,
                  })
                : await this.buildLaborLine({
                    tx,
                    tenantId,
                    taskId,
                    claims,
                    vehicleId: task.workshop_order.vehicle_id,
                    requestedCategoryId: dto.laborCategoryId,
                  });
            await assertOrderLineSumWithinCapAfterAdd(tx, {
              tenantId,
              siteId,
              orderId,
              added: [toCapAmounts(lineData)],
            });
            await assertNewLineNotBilled(tx, tenantId, taskId);
            const line = await tx.workshopTaskLineItem.create({
              data: lineData,
            });
            // A part line holds an OPEN ON_HAND reservation from the start when the site has the stock (AUT-2038).
            await reserveNewPartLines(
              tx,
              this.atp,
              lockReservationRows,
              tenantId,
              siteId,
              [line],
            );
            await proposeCoreLines(tx, {
              tenantId,
              lineIds: line.catalog_item_id ? [line.id] : [],
            });
            const versionUpdate = await tx.workshopTask.updateMany({
              where: { id: taskId, tenant_id: tenantId },
              data: { line_items_version: { increment: 1 } },
            });

            if (versionUpdate.count !== 1) {
              throw new ConflictException(
                'Workshop task changed while adding line',
              );
            }

            return {
              line: this.mapLine(line),
              lineItemsVersion: task.line_items_version + 1,
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (!this.isRetryableTransactionError(error)) {
          throw error;
        }
        if (attempt >= MAX_CATALOG_LINE_TRANSACTION_ATTEMPTS) {
          throw new ConflictException(
            'Catalog line conflicted with another request; please retry',
          );
        }
        return add(attempt + 1);
      }
    };

    return add(1);
  }

  private verifyToken(token: string) {
    try {
      return verifyCatalogHitPayload(token);
    } catch {
      throw new UnauthorizedException('Invalid catalog hit token');
    }
  }

  private assertUrlBinding(params: {
    claims: ReturnType<typeof verifyCatalogHitPayload>;
    tenantId: string;
    orderId: string;
    taskId: string;
  }): void {
    if (
      params.claims.tenantId !== params.tenantId ||
      params.claims.workshopOrderId !== params.orderId ||
      params.claims.taskId !== params.taskId
    ) {
      throw new ConflictException(
        'Catalog hit token binding conflicts with URL',
      );
    }
  }

  private assertCurrentBinding(
    task: WorkshopTaskForCatalogLine,
    claims: ReturnType<typeof verifyCatalogHitPayload>,
    orderId: string,
  ): void {
    if (
      task.workshop_order_id !== orderId ||
      task.workshop_order.vehicle_id !== claims.vehicleId
    ) {
      throw new ConflictException(
        'Catalog hit token binding conflicts with current workshop context',
      );
    }
  }

  private assertOrderEditable(order: {
    status: WorkshopOrderStatus;
    purpose: WorkshopOrderPurpose;
  }): void {
    if (
      order.status === WorkshopOrderStatus.INVOICED ||
      order.status === WorkshopOrderStatus.CANCELLED ||
      (order.purpose === WorkshopOrderPurpose.STOCK_PREP &&
        order.status === WorkshopOrderStatus.COMPLETED)
    ) {
      throw new ConflictException('Workshop order cannot be edited');
    }
  }

  /** Before the order row, as when work starts, the order is aborted or billed. */
  private async lockTasksOfOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
  ): Promise<void> {
    const tasks = await tx.workshopTask.findMany({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
      select: { id: true },
    });
    await lockWorkshopRows({
      tx,
      tableName: 'workshop_tasks',
      tenantId,
      ids: tasks.map((task) => task.id),
    });
  }

  private async lockEditableOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
  ): Promise<void> {
    // This is the only request-scoped FOR UPDATE query. Typed Prisma reads
    // cannot acquire row locks, and updating the order would emit a mutation.
    // eslint-disable-next-line no-restricted-syntax -- Tenant-qualified lock required to close the status race without a write.
    const orders = await tx.$queryRaw<
      Array<{
        id: string;
        status: WorkshopOrderStatus;
        purpose: WorkshopOrderPurpose;
      }>
    >`
      SELECT id, status, purpose
      FROM workshop_orders
      WHERE id = ${orderId} AND tenant_id = ${tenantId}
      FOR UPDATE
    `;
    const order = orders[0];
    if (!order) {
      throw new ConflictException(
        'Workshop order changed while adding catalog line',
      );
    }
    this.assertOrderEditable(order);
  }

  private async buildPartLine(params: {
    tx: Prisma.TransactionClient;
    tenantId: string;
    siteId: string;
    orderId: string;
    taskId: string;
    claims: ReturnType<typeof verifyCatalogHitPayload>;
  }): Promise<Prisma.WorkshopTaskLineItemUncheckedCreateInput> {
    const { tx, tenantId, siteId, orderId, taskId, claims } = params;
    const unitPrice = claims.unitPrice;
    const articleNumber = claims.articleNumber?.trim();
    if (unitPrice === undefined || unitPrice === null || !articleNumber) {
      throw new UnauthorizedException('Incomplete catalog hit token');
    }

    const brandId = await this.findOrCreateBrand(
      tx,
      tenantId,
      claims.brandLabel,
    );
    const catalogItem = await this.upsertCatalogItem({
      tx,
      tenantId,
      claims,
      brandId,
      unitPrice,
    });

    return {
      tenant_id: tenantId,
      workshop_task_id: taskId,
      type: WorkshopLineItemType.PART,
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      item_no: catalogItem.sku,
      description: claims.name,
      quantity: new Prisma.Decimal(1),
      catalog_item_id: catalogItem.id,
      // AUT-4354: the hit price is the sales price; the customer's price group applies on top.
      ...(await orderPartPriceColumns(
        tx,
        { tenantId, siteId, orderId, taskId },
        catalogItem.id,
      )),
      source_system: claims.sourceSystem,
      external_operation_code: null,
      fitment_notes: claims.fitmentNotes ?? null,
      cost_price_est: claims.costPriceEst ?? null,
      oem_numbers: claims.oemNumbers ?? Prisma.JsonNull,
      labor_category_id: null,
      hourly_rate_snapshot: null,
      catalog_hit_jti: claims.jti,
      labor_operation_id: null,
      standard_aw: null,
      actual_hours: null,
      internal_cost_rate: null,
    };
  }

  /** Planned hours of the hit, or its standard AW converted with the AW minutes of the vehicle make. */
  private async resolvePlannedHours(
    tx: Prisma.TransactionClient,
    tenantId: string,
    vehicleId: string | null,
    claims: ReturnType<typeof verifyCatalogHitPayload>,
    tenantDefault: number,
  ): Promise<Prisma.Decimal> {
    if (claims.plannedHours !== null && claims.plannedHours !== undefined) {
      return new Prisma.Decimal(claims.plannedHours);
    }
    const awMinutes = await resolveAwMinutes(
      tx,
      tenantId,
      vehicleId,
      tenantDefault,
    );
    return awToHours(claims.standardAw ?? 0, awMinutes);
  }

  private async buildLaborLine(params: {
    tx: Prisma.TransactionClient;
    tenantId: string;
    taskId: string;
    claims: ReturnType<typeof verifyCatalogHitPayload>;
    vehicleId: string | null;
    requestedCategoryId?: string;
  }): Promise<Prisma.WorkshopTaskLineItemUncheckedCreateInput> {
    const { tx, tenantId, taskId, claims, vehicleId, requestedCategoryId } =
      params;
    const settings = await tx.catalogProviderSettings.findFirst({
      where: { tenant_id: tenantId },
      select: {
        default_labor_category_id: true,
        aw_minutes: true,
      },
    });
    const laborCategoryId =
      requestedCategoryId ?? settings?.default_labor_category_id;

    if (!laborCategoryId) {
      throw new UnprocessableEntityException(
        'A labor category is required to add a labor line',
      );
    }

    const category = await tx.laborCategory.findFirst({
      where: { id: laborCategoryId, tenant_id: tenantId, is_active: true },
      select: {
        id: true,
        default_hourly_rate: true,
        default_internal_cost_rate: true,
      },
    });

    if (!category || category.default_hourly_rate === null) {
      throw new UnprocessableEntityException(
        'Labor category must have a selling rate',
      );
    }

    const operationCode = claims.externalOperationCode?.trim();
    if (!operationCode) {
      throw new UnauthorizedException('Incomplete catalog hit token');
    }

    const plannedHours = await this.resolvePlannedHours(
      tx,
      tenantId,
      vehicleId,
      claims,
      settings?.aw_minutes ?? DEFAULT_AW_MINUTES,
    );
    const hourlyRate = category.default_hourly_rate;

    return {
      tenant_id: tenantId,
      workshop_task_id: taskId,
      type: WorkshopLineItemType.LABOR,
      part_execution_status: null,
      item_no: operationCode,
      description: claims.name,
      quantity: plannedHours,
      unit_price: hourlyRate,
      catalog_item_id: null,
      source_system: claims.sourceSystem,
      external_operation_code: operationCode,
      fitment_notes: null,
      cost_price_est: null,
      oem_numbers: Prisma.JsonNull,
      labor_category_id: category.id,
      hourly_rate_snapshot: hourlyRate,
      catalog_hit_jti: claims.jti,
      labor_operation_id: null,
      standard_aw: claims.standardAw ?? null,
      actual_hours: null,
      internal_cost_rate: category.default_internal_cost_rate ?? null,
    };
  }

  private async findOrCreateBrand(
    tx: Prisma.TransactionClient,
    tenantId: string,
    brandLabel: string | null | undefined,
  ): Promise<number> {
    const name = brandLabel?.trim() || 'UNKNOWN';
    const normalizedName = normalizeVehicleMakeAlias(name) || 'UNKNOWN';
    const existing = await tx.brand.findFirst({
      where: { tenant_id: tenantId, normalized_name: normalizedName },
      select: { id: true },
    });
    if (existing) {
      return existing.id;
    }

    const created = await tx.brand.create({
      data: {
        tenant_id: tenantId,
        name,
        normalized_name: normalizedName,
        isPartManufacturer: true,
      },
      select: { id: true },
    });
    return created.id;
  }

  private async upsertCatalogItem(params: {
    tx: Prisma.TransactionClient;
    tenantId: string;
    claims: ReturnType<typeof verifyCatalogHitPayload>;
    brandId: number;
    unitPrice: number;
  }): Promise<CatalogItemRecord> {
    const { tx, tenantId, claims, brandId, unitPrice } = params;
    const identityWhere = {
      tenant_id: tenantId,
      source_system: claims.sourceSystem,
      external_article_id: claims.externalId,
    };
    const mutableData = {
      name: claims.name,
      cost_price: claims.costPriceEst ?? null,
      retail_price: new Prisma.Decimal(unitPrice),
      unit: claims.unit?.trim() || 'pcs',
      ean: claims.ean ?? null,
      oem_numbers: claims.oemNumbers ?? Prisma.JsonNull,
      brand_id: brandId,
    };
    const existing = await tx.catalogItem.findFirst({
      where: identityWhere,
      select: { id: true, sku: true },
    });

    if (existing) {
      // A booked part keeps its stored unit (AUT-2554); adding a line must not block on it.
      const dataWithoutUnit: Partial<typeof mutableData> = { ...mutableData };
      delete dataWithoutUnit.unit;
      const unitLocked = await hasUnitLockingActivity(
        tx,
        tenantId,
        existing.id,
      );
      const updated = await tx.catalogItem.updateMany({
        where: { id: existing.id, tenant_id: tenantId },
        data: unitLocked ? dataWithoutUnit : mutableData,
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'Catalog item changed while adding workshop line',
        );
      }
      return existing;
    }

    const sku = await this.buildSku(tx, tenantId, claims);
    const createData = {
      tenant_id: tenantId,
      sku,
      revenue_group_id: await resolveRevenueGroupId(tx, tenantId, undefined),
      ...mutableData,
      source_system: claims.sourceSystem,
      external_article_id: claims.externalId,
    } satisfies Prisma.CatalogItemUncheckedCreateInput;

    return tx.catalogItem.create({
      data: createData,
      select: { id: true, sku: true },
    });
  }

  private async buildSku(
    tx: Prisma.TransactionClient,
    tenantId: string,
    claims: ReturnType<typeof verifyCatalogHitPayload>,
  ): Promise<string> {
    const candidates = ([8, 12] as const).map((hashLength) =>
      this.buildSkuWithHash(tenantId, claims, hashLength),
    );
    const existingItems = await tx.catalogItem.findMany({
      where: { tenant_id: tenantId, sku: { in: candidates } },
      select: { sku: true },
    });
    const occupiedSkus = new Set(existingItems.map((item) => item.sku));
    const availableSku = candidates.find(
      (candidate) => !occupiedSkus.has(candidate),
    );

    if (!availableSku) {
      throw new ConflictException(
        'Unable to allocate a unique catalog item SKU; please retry',
      );
    }

    return availableSku;
  }

  private buildSkuWithHash(
    tenantId: string,
    claims: ReturnType<typeof verifyCatalogHitPayload>,
    hashLength: 8 | 12,
  ): string {
    const hash = catalogHitSkuHash(
      tenantId,
      claims.sourceSystem,
      claims.externalId,
      hashLength,
    );
    return [
      normalizeSourceSegment(claims.sourceSystem),
      normalizeCompactSegment(claims.brandLabel ?? '') || 'UNKNOWN',
      normalizeCompactSegment(claims.articleNumber ?? '') || 'UNKNOWN',
      hash,
    ].join('-');
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }

  private isRetryableTransactionError(error: unknown): boolean {
    return this.isUniqueViolation(error) || isRetryableTransactionError(error);
  }

  private mapLine(line: CatalogLineRecord) {
    return {
      id: line.id,
      type: line.type,
      itemNo: line.item_no,
      description: line.description,
      qty: Number(line.quantity),
      unitPrice: Number(line.unit_price),
      partExecutionStatus: line.part_execution_status,
      catalogItemId: line.catalog_item_id,
      sourceSystem: line.source_system,
      externalOperationCode: line.external_operation_code,
      fitmentNotes: line.fitment_notes,
      costPriceEst:
        line.cost_price_est === null ? null : Number(line.cost_price_est),
      oemNumbers: toStringArray(line.oem_numbers),
      laborCategoryId: line.labor_category_id,
      hourlyRateSnapshot:
        line.hourly_rate_snapshot === null
          ? null
          : Number(line.hourly_rate_snapshot),
      catalogHitJti: line.catalog_hit_jti,
      laborOperationId: line.labor_operation_id,
      standardAw: line.standard_aw === null ? null : Number(line.standard_aw),
      actualHours:
        line.actual_hours === null ? null : Number(line.actual_hours),
      internalCostRate:
        line.internal_cost_rate === null
          ? null
          : Number(line.internal_cost_rate),
    };
  }
}

function normalizeSourceSegment(value: string): string {
  return (
    value
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24) || 'UNKNOWN'
  );
}

function normalizeCompactSegment(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 24);
}

function toStringArray(value: Prisma.JsonValue | null): string[] | null {
  if (
    !Array.isArray(value) ||
    !value.every((entry) => typeof entry === 'string')
  ) {
    return null;
  }
  return value;
}
