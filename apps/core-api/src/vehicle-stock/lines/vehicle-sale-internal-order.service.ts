import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import {
  VehicleSaleLineType,
  WorkshopLineItemType,
  WorkshopOrderPurpose,
  type Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { resolveActiveEmployeeIdForAuthUser } from '../../employee/resolve-active-employee-for-auth-user.js';
import { AtpService } from '../../inventory/atp.service.js';
import { convertGrossUnitPriceToNet } from '../../invoices/invoice-snapshot-v2.js';
import {
  assertNoLiveOrderForVehicle,
  insertWorkshopOrder,
  reserveStockPrepVehicle,
} from '../../workshop/workshop-intake-insert.helpers.js';
import { validateStockPrepVehicle } from '../../workshop/workshop-intake-vehicle.helpers.js';
import { generateNextWorkshopOrderNumber } from '../../workshop/workshop-intake-number.helpers.js';
import { reserveNewPartLines } from '../../workshop/workshop-line-reservation.helpers.js';
import { createNewTaskLineItems } from '../../workshop/workshop-task-line-items.helpers.js';
import {
  executeTaskCreation,
  lockReservationRows,
} from '../../workshop/workshop-task.helpers.js';
import { VehicleSaleService } from '../vehicle-sale.service.js';
import type { CreateVehicleSaleInternalOrderDto } from '../dto/vehicle-sale-internal-order.dto.js';
import {
  internalOrderOf,
  openStockPrepWhere,
} from './vehicle-sale-internal-order.js';
import { lockSaleDraft, type LockedDraft } from './vehicle-sale-draft-lock.js';

export const VEHICLE_SALE_INTERNAL_ORDER_NOTHING =
  'VEHICLE_SALE_INTERNAL_ORDER_NOTHING';

type Line = LockedDraft['lines'][number];

/** Accessories of the parts store and fitting work that are not on an internal order yet. */
function linesToOrder(lines: readonly Line[]): Line[] {
  return lines.filter(
    (line) =>
      !internalOrderOf(line.workshop_task_line_item) &&
      (line.line_type === VehicleSaleLineType.FITTING ||
        (line.line_type === VehicleSaleLineType.ACCESSORY &&
          line.catalog_item_id !== null)),
  );
}

/**
 * The one internal order of the sale's car (AUT-4551): accessories are part lines that reserve stock, fitting is a
 * labor line. Both costs reach the car once, when the workshop completes the order.
 */
@Injectable()
export class VehicleSaleInternalOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly sales: VehicleSaleService,
    private readonly atp: AtpService,
  ) {}

  async create(saleId: string, dto: CreateVehicleSaleInternalOrderDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const serviceAdvisorId = await resolveActiveEmployeeIdForAuthUser(
      this.prisma,
      this.tenantContext.getAuthenticatedUser(),
      tenantId,
    );
    await this.prisma.$transaction(async (tx) => {
      // The sale row lock: a second click finds the lines already on the order.
      const draft = await lockSaleDraft(tx, tenantId, siteIds, saleId);
      const lines = linesToOrder(draft.lines);
      if (lines.length === 0) {
        throw new UnprocessableEntityException({
          code: VEHICLE_SALE_INTERNAL_ORDER_NOTHING,
          message: 'No accessory or fitting position is waiting for the order.',
        });
      }
      const orderId = await this.openOrderId(draft, serviceAdvisorId);
      await this.addTask(draft, orderId, dto.task_title, lines);
    });
    return this.sales.findOne(saleId);
  }

  /** The car's open internal order, or a new one; the new one puts the car into preparation. */
  private async openOrderId(
    draft: LockedDraft,
    serviceAdvisorId: string | null,
  ): Promise<string> {
    const { tx, tenantId, siteId, vehicle } = draft;
    const open = await tx.workshopOrder.findFirst({
      where: openStockPrepWhere({ tenantId, siteId, vehicleId: vehicle.id }),
      select: { id: true },
    });
    if (open) return open.id;
    validateStockPrepVehicle(vehicle);
    await assertNoLiveOrderForVehicle(tx, tenantId, siteId, vehicle.id);
    await reserveStockPrepVehicle(tx, tenantId, vehicle.id);
    const order = await insertWorkshopOrder({
      tx,
      tenantId,
      siteId,
      purpose: WorkshopOrderPurpose.STOCK_PREP,
      dto: {
        vehicleId: vehicle.id,
        notes: draft.saleNumber,
      },
      booked: null,
      orderNumber: await generateNextWorkshopOrderNumber(tx, tenantId),
      serviceAdvisorId,
    });
    return order.id;
  }

  private async addTask(
    draft: LockedDraft,
    orderId: string,
    title: string,
    lines: readonly Line[],
  ): Promise<void> {
    const { tx, tenantId, siteId } = draft;
    const { order, task, nextOrderStatus } = await executeTaskCreation({
      tx,
      tenantId,
      siteId,
      orderId,
      dto: { title },
    });
    if (nextOrderStatus !== order.status) {
      await tx.workshopOrder.updateMany({
        where: { id: orderId, tenant_id: tenantId, site_id: siteId },
        data: { status: nextOrderStatus },
      });
    }
    const articles = await this.articlesOf(tx, tenantId, lines);
    const items = lines.map((line) => this.toOrderItem(line, articles));
    const created = await createNewTaskLineItems(
      tx,
      tenantId,
      task.id,
      items,
      undefined,
      siteId,
    );
    await reserveNewPartLines(
      tx,
      this.atp,
      lockReservationRows,
      tenantId,
      siteId,
      created,
    );
    // Created in the order of `lines`.
    for (const [index, line] of lines.entries()) {
      await tx.vehicleSaleLine.updateMany({
        where: { id: line.id, tenant_id: tenantId },
        data: { workshop_task_line_item_id: created[index].id },
      });
    }
  }

  private async articlesOf(
    tx: Prisma.TransactionClient,
    tenantId: string,
    lines: readonly Line[],
  ) {
    const ids = lines.flatMap((line) => line.catalog_item_id ?? []);
    const rows = await tx.catalogItem.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: { id: true, sku: true },
    });
    return new Map(rows.map((row) => [row.id, row.sku]));
  }

  private toOrderItem(line: Line, articles: ReadonlyMap<string, string>) {
    const isPart = line.line_type === VehicleSaleLineType.ACCESSORY;
    return {
      type: isPart ? WorkshopLineItemType.PART : WorkshopLineItemType.LABOR,
      itemNo: (isPart && articles.get(line.catalog_item_id ?? '')) || '',
      description: line.description,
      qty: Number(line.quantity),
      unitPrice: Number(
        convertGrossUnitPriceToNet(line.unit_price_gross, line.tax_rate),
      ),
      ...(isPart ? { catalogItemId: line.catalog_item_id ?? undefined } : {}),
    };
  }
}
