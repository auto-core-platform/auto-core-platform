import { Injectable, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  VehicleLedgerEntryType,
  VehicleStockStatus,
  WorkshopLineItemType,
  WorkshopOrderPurpose,
  WorkshopPartLineExecutionStatus,
  TransactionType,
  VehicleCostCategory,
  VehicleInventoryRole,
  type VehicleLedgerEntry,
} from '@prisma/client';
import { FinanceService } from '../finance/finance.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  partCostMissing,
  resolveFeeCosts,
  resolveLaborCostRates,
} from './stock-prep-cost.js';
import { laborLineHours } from '../common/labor/labor-line-hours.js';

const DEALER_INVENTORY_ROLES = new Set<VehicleInventoryRole>([
  VehicleInventoryRole.USED,
  VehicleInventoryRole.NEW,
  VehicleInventoryRole.DEMO,
]);

export type VehicleLedgerAppendInput = {
  vehicleId: string;
  entryType: VehicleLedgerEntryType;
  amount: Prisma.Decimal;
  postingDate?: Date;
  vehiclePurchaseId?: string;
  vehicleSaleId?: string;
  workshopOrderId?: string;
  notes?: string;
  costCategory?: VehicleCostCategory;
  supplier?: string;
  documentReference?: string;
  reversalOfId?: string;
  /** Sets the stock cycle of the row; opening-balance purchases share one (AUT-4384). */
  createdAt?: Date;
  /** Whose lock date applies; default is the active site's company. */
  legalEntityId?: string;
  /** The row belongs to an earlier stock cycle: the car's current cost stays (AUT-4605). */
  keepStockCost?: boolean;
};

/** Entry types whose amount is part of a stock car's running cost. */
const RUNNING_COST_TYPES = new Set<VehicleLedgerEntryType>([
  VehicleLedgerEntryType.WORKSHOP_COST,
  VehicleLedgerEntryType.ADJUSTMENT,
  VehicleLedgerEntryType.PURCHASE_CORRECTION,
]);

@Injectable()
export class VehicleLedgerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly financeService: FinanceService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async append(
    input: VehicleLedgerAppendInput,
    tx?: Prisma.TransactionClient,
  ): Promise<VehicleLedgerEntry> {
    if (!tx) {
      return this.prisma.$transaction((transaction) =>
        this.append(input, transaction),
      );
    }
    const tenantId = await this.tenantContext.getTenantId();
    const postingDate = input.postingDate ?? new Date();
    await this.financeService.validateTransactionDate(
      postingDate,
      tx,
      input.legalEntityId,
    );

    const db = tx;
    const vehicle = await db.vehicle.findFirst({
      where: { id: input.vehicleId, tenant_id: tenantId },
      select: {
        id: true,
        site_id: true,
        inventory_role: true,
        stock_status: true,
        stock_received_at: true,
      },
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle ${input.vehicleId} not found`);
    }

    const entry = await db.vehicleLedgerEntry.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: input.vehicleId,
        entry_type: input.entryType,
        amount: input.amount,
        posting_date: postingDate,
        vehicle_purchase_id: input.vehiclePurchaseId,
        vehicle_sale_id: input.vehicleSaleId,
        workshop_order_id: input.workshopOrderId,
        notes: input.notes,
        cost_category: input.costCategory,
        supplier: input.supplier,
        document_reference: input.documentReference,
        reversal_of_id: input.reversalOfId,
        createdAt: input.createdAt,
      },
    });
    if (
      !input.keepStockCost &&
      RUNNING_COST_TYPES.has(input.entryType) &&
      DEALER_INVENTORY_ROLES.has(vehicle.inventory_role) &&
      vehicle.stock_status !== null &&
      vehicle.site_id
    ) {
      await db.vehicle.updateMany({
        where: {
          id: input.vehicleId,
          tenant_id: tenantId,
          site_id: vehicle.site_id,
          inventory_role: {
            in: [
              VehicleInventoryRole.USED,
              VehicleInventoryRole.NEW,
              VehicleInventoryRole.DEMO,
            ],
          },
          stock_status: { not: null },
        },
        data: { stock_cost_basis: { increment: input.amount } },
      });
    }
    return entry;
  }

  async listForVehicle(vehicleId: string, tx?: Prisma.TransactionClient) {
    const tenantId = await this.tenantContext.getTenantId();
    const db = tx ?? this.prisma;
    return db.vehicleLedgerEntry.findMany({
      where: { tenant_id: tenantId, vehicle_id: vehicleId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async completeStockPrep(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
    siteId: string,
  ) {
    const order = await tx.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      include: {
        vehicle: true,
        tasks: {
          include: {
            line_items: {
              include: { catalog_item: { select: { cost_price: true } } },
            },
          },
        },
      },
    });
    if (!order || order.purpose !== WorkshopOrderPurpose.STOCK_PREP) {
      return;
    }

    const alreadyPosted = await tx.vehicleLedgerEntry.findFirst({
      where: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        entry_type: {
          in: [
            VehicleLedgerEntryType.WORKSHOP_COST,
            VehicleLedgerEntryType.ADJUSTMENT,
          ],
        },
      },
    });
    if (alreadyPosted) {
      return;
    }

    const lines = (order.tasks ?? []).flatMap((task) => task.line_items ?? []);
    const consumption = await tx.inventoryTransaction.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        type: TransactionType.WORKSHOP_CONSUMPTION,
        parts_reservation: {
          workshop_task_line_item: {
            workshop_task: { workshop_order_id: orderId },
          },
        },
      },
      select: {
        quantity: true,
        cost_basis: true,
        parts_reservation: {
          select: {
            workshop_task_line_item: { select: { description: true } },
          },
        },
      },
    });
    const unpriced = consumption.filter((entry) => entry.cost_basis === null);
    if (unpriced.length > 0) {
      throw partCostMissing(
        unpriced.flatMap(
          (entry) =>
            entry.parts_reservation?.workshop_task_line_item.description ?? [],
        ),
      );
    }

    const laborLines = lines.filter(
      (line) =>
        line.type === WorkshopLineItemType.LABOR &&
        line.part_execution_status !==
          WorkshopPartLineExecutionStatus.CANCELLED,
    );
    const ratedLines = await resolveLaborCostRates(tx, tenantId, laborLines);
    const feeCosts = resolveFeeCosts(lines);

    const amount = consumption
      .reduce(
        (sum, entry) =>
          sum.add(
            new Prisma.Decimal(entry.quantity).abs().mul(entry.cost_basis!),
          ),
        new Prisma.Decimal(0),
      )
      .add(
        ratedLines.reduce((sum, line) => {
          const hours = line.actual_hours ?? laborLineHours(line);
          return sum.add(hours.mul(line.internal_cost_rate));
        }, new Prisma.Decimal(0)),
      );

    if (amount.gt(0)) {
      await this.append(
        {
          vehicleId: order.vehicle_id,
          entryType: VehicleLedgerEntryType.WORKSHOP_COST,
          amount,
          workshopOrderId: order.id,
        },
        tx,
      );
    }
    await this.bookFeeCosts(tx, order, feeCosts);

    const restoreStatus = order.vehicle?.reserved_for_customer_id
      ? VehicleStockStatus.RESERVED
      : VehicleStockStatus.IN_STOCK;
    await tx.vehicle.updateMany({
      where: {
        id: order.vehicle_id,
        tenant_id: tenantId,
        stock_status: VehicleStockStatus.IN_PREP,
      },
      data: { stock_status: restoreStatus },
    });
  }

  /** External cost of the car, one row per fee line so it carries the line's text (AUT-4682). */
  private async bookFeeCosts(
    tx: Prisma.TransactionClient,
    order: { id: string; vehicle_id: string },
    feeCosts: ReturnType<typeof resolveFeeCosts>,
  ): Promise<void> {
    for (const fee of feeCosts) {
      await this.append(
        {
          vehicleId: order.vehicle_id,
          entryType: VehicleLedgerEntryType.ADJUSTMENT,
          costCategory: VehicleCostCategory.OTHER,
          amount: fee.cost,
          notes: fee.description,
          workshopOrderId: order.id,
        },
        tx,
      );
    }
  }
}
