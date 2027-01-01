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
import { findSaleForLateCost } from './vehicle-cost-sale.js';
import { lockSitesBeforeFinanceSettings } from '../site/document-retarget.helpers.js';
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

  /**
   * On a car in stock the cost joins its cost basis. On a sold car (AUT-3589) it is also booked
   * against that sale's result; invoice and VAT stay as issued.
   */
  async create(vehicleId: string, dto: CreateVehicleCostDto) {
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      const sale = await this.findSaleIfSold(tx, tenantId, vehicleId);
      const amount = new Prisma.Decimal(dto.amount);
      const row = {
        vehicleId,
        amount: dto.kind === 'CREDIT' ? amount.neg() : amount,
        postingDate: dto.postingDate ? new Date(dto.postingDate) : new Date(),
        costCategory: dto.category,
        supplier: dto.supplier?.trim() || undefined,
        documentReference: dto.documentReference?.trim() || undefined,
        notes: dto.notes?.trim() || undefined,
        // Right after the sale: part of that stock cycle, never of the sale's frozen tax.
        createdAt: sale ? new Date(sale.soldAt.getTime() + 1) : undefined,
      };
      const entry = await this.ledger.append(
        { ...row, entryType: VehicleLedgerEntryType.ADJUSTMENT },
        tx,
      );
      if (sale) {
        await this.ledger.append(
          {
            ...row,
            entryType: VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
            vehicleSaleId: sale.id,
          },
          tx,
        );
      }
      return entry;
    });
  }

  /** Null for a car in stock; the sale for a sold one; throws when no cost can be booked. */
  private async findSaleIfSold(
    tx: Prisma.TransactionClient,
    tenantId: string,
    vehicleId: string,
  ) {
    const siteId = await this.siteContext.getSiteId();
    const stock = await this.findDealerStock(tx, tenantId, siteId, vehicleId);
    if (stock) {
      this.assertBookableStatus(stock.stock_status);
      return null;
    }
    // A take-back of the sale locks the site too, so it cannot slip in between.
    await lockSitesBeforeFinanceSettings(tx, tenantId, [siteId]);
    const sale = await findSaleForLateCost(tx, tenantId, siteId, vehicleId);
    if (!sale) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: `Vehicle ${vehicleId} not found`,
      });
    }
    return sale;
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

  /** Tenant and site scoped; a cancel needs the car in stock, a sold car is corrected by a credit. */
  private async assertBookableVehicle(
    tx: Prisma.TransactionClient,
    tenantId: string,
    vehicleId: string,
  ) {
    const siteId = await this.siteContext.getSiteId();
    const vehicle = await this.findDealerStock(tx, tenantId, siteId, vehicleId);
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: `Vehicle ${vehicleId} not found`,
      });
    }
    this.assertBookableStatus(vehicle.stock_status);
  }

  private findDealerStock(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    vehicleId: string,
  ) {
    return tx.vehicle.findFirst({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        location: { site_id: siteId },
        inventory_role: { in: DEALER_ROLES },
        stock_status: { not: null },
      },
      select: { stock_status: true },
    });
  }

  private assertBookableStatus(status: VehicleStockStatus | null) {
    if (!status || !BOOKABLE_STATUSES.includes(status)) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_COST_NOT_ALLOWED',
        message: 'Cost cannot be booked on a vehicle that is not in stock',
      });
    }
  }
}
