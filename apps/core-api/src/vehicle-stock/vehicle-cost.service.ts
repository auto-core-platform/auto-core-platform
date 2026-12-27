import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleInventoryRole,
  VehicleLedgerEntryType,
  VehicleStockStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { VehicleLedgerService } from './vehicle-ledger.service.js';
import { currentPurchaseReceivedAt } from './vehicle-cost.js';
import type { CreateVehicleCostDto } from './dto/vehicle-cost.dto.js';

const DEALER_ROLES: VehicleInventoryRole[] = [
  VehicleInventoryRole.USED,
  VehicleInventoryRole.NEW,
  VehicleInventoryRole.DEMO,
];

const BOOKABLE_STATUSES: VehicleStockStatus[] = [
  VehicleStockStatus.IN_STOCK,
  VehicleStockStatus.RESERVED,
  VehicleStockStatus.IN_PREP,
];

/** Books external cost (paint shop, transport, external inspection) on a stock vehicle and cancels it again (AUT-1706). */
@Injectable()
export class VehicleCostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly ledger: VehicleLedgerService,
  ) {}

  async create(vehicleId: string, dto: CreateVehicleCostDto) {
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      await this.assertBookableVehicle(tx, tenantId, vehicleId);
      return this.ledger.append(
        {
          vehicleId,
          entryType: VehicleLedgerEntryType.ADJUSTMENT,
          amount: new Prisma.Decimal(dto.amount),
          postingDate: dto.postingDate ? new Date(dto.postingDate) : undefined,
          costCategory: dto.category,
          supplier: dto.supplier?.trim() || undefined,
          documentReference: dto.documentReference?.trim() || undefined,
          notes: dto.notes?.trim() || undefined,
        },
        tx,
      );
    });
  }

  async reverse(vehicleId: string, entryId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.assertBookableVehicle(tx, tenantId, vehicleId);
        const entry = await tx.vehicleLedgerEntry.findFirst({
          where: {
            id: entryId,
            tenant_id: tenantId,
            vehicle_id: vehicleId,
            entry_type: VehicleLedgerEntryType.ADJUSTMENT,
            cost_category: { not: null },
            reversal_of_id: null,
          },
        });
        if (!entry) {
          throw new NotFoundException({
            code: 'VEHICLE_COST_ENTRY_NOT_FOUND',
            message: `Cost entry ${entryId} not found`,
          });
        }
        await this.assertOfCurrentPurchase(tx, tenantId, entry);
        const existing = await tx.vehicleLedgerEntry.findFirst({
          where: { tenant_id: tenantId, reversal_of_id: entry.id },
          select: { id: true },
        });
        if (existing) {
          throw this.alreadyReversed();
        }
        return this.ledger.append(
          {
            vehicleId,
            entryType: VehicleLedgerEntryType.ADJUSTMENT,
            amount: entry.amount.neg(),
            reversalOfId: entry.id,
            workshopOrderId: entry.workshop_order_id ?? undefined,
            costCategory: entry.cost_category ?? undefined,
            supplier: entry.supplier ?? undefined,
            documentReference: entry.document_reference ?? undefined,
          },
          tx,
        );
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw this.alreadyReversed();
      }
      throw error;
    }
  }

  /** A counter row counts in the current cycle, so an earlier purchase's cost stays (AUT-3580). */
  private async assertOfCurrentPurchase(
    tx: Prisma.TransactionClient,
    tenantId: string,
    entry: { vehicle_id: string; createdAt: Date },
  ) {
    const receipts = await tx.vehicleLedgerEntry.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_id: entry.vehicle_id,
        entry_type: VehicleLedgerEntryType.PURCHASE,
        vehicle_purchase_id: { not: null },
        reversal_of_id: null,
        amount: { gte: 0 },
      },
      select: { vehicle_purchase_id: true, createdAt: true },
    });
    const receivedAt = currentPurchaseReceivedAt(receipts);
    if (receivedAt && entry.createdAt < receivedAt) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_COST_EARLIER_PURCHASE',
        message: 'A cost of an earlier purchase cannot be cancelled',
      });
    }
  }

  private alreadyReversed() {
    return new ConflictException({
      code: 'VEHICLE_COST_ALREADY_REVERSED',
      message: 'This cost entry has already been cancelled',
    });
  }

  /** Tenant and site scoped; sold vehicles are closed for new cost (the margin is already invoiced). */
  private async assertBookableVehicle(
    tx: Prisma.TransactionClient,
    tenantId: string,
    vehicleId: string,
  ) {
    const siteId = await this.siteContext.getSiteId();
    const vehicle = await tx.vehicle.findFirst({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        location: { site_id: siteId },
        inventory_role: { in: DEALER_ROLES },
        stock_status: { not: null },
      },
      select: { stock_status: true },
    });
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: `Vehicle ${vehicleId} not found`,
      });
    }
    if (
      !vehicle.stock_status ||
      !BOOKABLE_STATUSES.includes(vehicle.stock_status)
    ) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_COST_NOT_ALLOWED',
        message: 'Cost cannot be booked on a vehicle that is not in stock',
      });
    }
  }
}
