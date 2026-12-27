import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  VehicleAcquisitionKind,
  VehiclePurchaseSellerType,
  VehiclePurchaseStatus,
  VehicleSaleStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertPersistedSiteId,
  lockSitesAndAssertActive,
} from '../site/document-retarget.helpers.js';
import { AuditService } from '../audit/audit.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { VehicleSaleService } from './vehicle-sale.service.js';
import {
  assertStockDataOverwriteConfirmed,
  assertVinNotInStock,
  generateNextVehiclePurchaseNumber,
} from './vehicle-purchase.helpers.js';
import { collectOverwriteWarnings } from './vehicle-overwrite-warnings.js';
import {
  assertTradeInFirstRegistrationNotFuture,
  assertTradeInIsNotSoldVehicle,
  assertValidTradeInAllowance,
} from './vehicle-trade-in.js';
import {
  actualValueToStore,
  isActualValueCountry,
} from './trade-in-actual-value.js';
import { privatePartyId } from './financing/vehicle-sale-financing.rules.js';
import { VehicleSaleTradeInReturnService } from './vehicle-sale-trade-in-return.service.js';
import type { UpsertVehicleSaleTradeInDto } from './dto/upsert-vehicle-sale-trade-in.dto.js';

const TRADE_IN_CHANGED_MESSAGE =
  'Trade-in vehicle changed concurrently. Please refresh.';
const SALE_CHANGED_MESSAGE =
  'Vehicle sale state or site changed concurrently. Please refresh.';

/**
 * Trade-in on a DRAFT vehicle sale (AUT-443). The trade-in vehicle is a VehiclePurchase with
 * acquisition_kind TRADE_IN and seller_type CUSTOMER (the buyer); its purchase_price is the
 * allowance. The purchase is owned by the sale: it is created, edited and removed only here.
 */
@Injectable()
export class VehicleSaleTradeInService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly sales: VehicleSaleService,
    private readonly auditService: AuditService,
    private readonly requestContext: RequestContextService,
    private readonly tradeInReturn: VehicleSaleTradeInReturnService,
  ) {}

  async upsert(saleId: string, dto: UpsertVehicleSaleTradeInDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const { sale, tradeIn: existing } = await this.loadDraftSale(
      tenantId,
      saleId,
    );
    const siteId = assertPersistedSiteId(
      sale.site_id,
      'Vehicle sale site ownership is required',
    );

    const allowance = new Prisma.Decimal(dto.allowance);
    assertValidTradeInAllowance(allowance, sale.sale_price);
    assertTradeInIsNotSoldVehicle(dto.vin, sale.vehicle.vin);
    assertTradeInFirstRegistrationNotFuture(
      dto.first_registration_date,
      new Date(),
    );

    if (existing && existing.status !== VehiclePurchaseStatus.DRAFT) {
      throw new ConflictException({
        code: 'VEHICLE_SALE_TRADE_IN_RECEIVED',
        message:
          'The trade-in vehicle is already received and can no longer be changed on this sale.',
      });
    }
    await this.assertTradeInVehicleTakeover(
      tenantId,
      privatePartyId(sale),
      dto,
    );
    const purchaseNumber = existing
      ? null
      : await generateNextVehiclePurchaseNumber(this.prisma, tenantId);
    const identity = {
      ...buildTradeInIdentity(dto, allowance),
      trade_in_actual_value: (await isActualValueCountry(
        this.prisma,
        tenantId,
        siteId,
      ))
        ? actualValueToStore(dto.actual_value, allowance)
        : null,
    };

    await this.prisma.$transaction(async (tx) => {
      await lockSitesAndAssertActive(tx, tenantId, [siteId]);

      let purchaseId: string;
      if (existing) {
        // Lock the sale row first, the order finalize uses, so a save cannot race an invoice.
        const sold = await tx.vehicleSale.updateMany({
          where: {
            id: sale.id,
            tenant_id: tenantId,
            site_id: siteId,
            status: VehicleSaleStatus.DRAFT,
            trade_in_purchase_id: existing.id,
          },
          data: { trade_in_purchase_id: existing.id },
        });
        if (sold.count !== 1) {
          throw new ConflictException({
            code: 'VEHICLE_SALE_STATE_CHANGED',
            message: SALE_CHANGED_MESSAGE,
          });
        }
        const guarded = await tx.vehiclePurchase.updateMany({
          where: {
            id: existing.id,
            tenant_id: tenantId,
            site_id: siteId,
            acquisition_kind: VehicleAcquisitionKind.TRADE_IN,
            status: VehiclePurchaseStatus.DRAFT,
          },
          data: identity,
        });
        if (guarded.count !== 1) {
          throw new ConflictException({
            code: 'VEHICLE_SALE_TRADE_IN_CHANGED',
            message: TRADE_IN_CHANGED_MESSAGE,
          });
        }
        purchaseId = existing.id;
      } else {
        const created = await tx.vehiclePurchase.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            purchase_number: purchaseNumber as string,
            seller_type: VehiclePurchaseSellerType.CUSTOMER,
            customer_id: privatePartyId(sale),
            acquisition_kind: VehicleAcquisitionKind.TRADE_IN,
            ...identity,
          },
        });
        const linked = await tx.vehicleSale.updateMany({
          where: {
            id: sale.id,
            tenant_id: tenantId,
            site_id: siteId,
            status: VehicleSaleStatus.DRAFT,
            trade_in_purchase_id: null,
          },
          data: { trade_in_purchase_id: created.id },
        });
        if (linked.count !== 1) {
          throw new ConflictException({
            code: 'VEHICLE_SALE_STATE_CHANGED',
            message: SALE_CHANGED_MESSAGE,
          });
        }
        purchaseId = created.id;
      }

      const saved = await tx.vehiclePurchase.findFirstOrThrow({
        where: { id: purchaseId, tenant_id: tenantId, site_id: siteId },
      });
      await this.recordAudit(tx, tenantId, saleId, {
        before: existing ? tradeInAuditSnapshot(existing) : null,
        after: tradeInAuditSnapshot(saved),
      });
    });

    return this.sales.findOne(saleId);
  }

  async remove(saleId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const { sale, tradeIn: existing } = await this.loadDraftSale(
      tenantId,
      saleId,
    );
    if (!existing) {
      return this.sales.findOne(saleId);
    }
    const siteId = assertPersistedSiteId(
      sale.site_id,
      'Vehicle sale site ownership is required',
    );

    const afterCommit = await this.prisma.$transaction(async (tx) => {
      await lockSitesAndAssertActive(tx, tenantId, [siteId]);

      // Unlink before deleting: sale -> purchase is a RESTRICT foreign key.
      const unlinked = await tx.vehicleSale.updateMany({
        where: {
          id: sale.id,
          tenant_id: tenantId,
          site_id: siteId,
          status: VehicleSaleStatus.DRAFT,
          trade_in_purchase_id: existing.id,
        },
        data: { trade_in_purchase_id: null },
      });
      if (unlinked.count !== 1) {
        throw new ConflictException({
          code: 'VEHICLE_SALE_STATE_CHANGED',
          message: SALE_CHANGED_MESSAGE,
        });
      }

      let takeDownListing: (() => Promise<void>) | undefined;
      if (existing.status === VehiclePurchaseStatus.RECEIVED) {
        takeDownListing = await this.tradeInReturn.undoIntakeTx(
          tx,
          sale.id,
          existing.id,
          tenantId,
          siteId,
        );
      } else {
        await deleteDraftTradeInPurchase(tx, {
          id: existing.id,
          tenantId,
          siteId,
        });
      }

      await this.recordAudit(tx, tenantId, saleId, {
        before: tradeInAuditSnapshot(existing),
        after: null,
      });
      return takeDownListing;
    });
    await afterCommit?.();

    return this.sales.findOne(saleId);
  }

  /** Same checks as a purchase: no VIN from own stock, and a known vehicle only on confirmation. */
  private async assertTradeInVehicleTakeover(
    tenantId: string,
    buyerId: string,
    dto: UpsertVehicleSaleTradeInDto,
  ): Promise<void> {
    await assertVinNotInStock(this.prisma, tenantId, dto.vin);
    if (dto.confirm_stock_data_overwrite) return;
    const known = await this.prisma.vehicle.findFirst({
      where: { tenant_id: tenantId, vin: dto.vin },
    });
    if (!known) return;
    assertStockDataOverwriteConfirmed(
      known,
      dto,
      false,
      await collectOverwriteWarnings({
        client: this.prisma,
        tenantId,
        vehicle: known,
        incoming: { ...dto, customer_id: buyerId },
      }),
    );
  }

  private async loadDraftSale(tenantId: string, saleId: string) {
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const sale = await this.prisma.vehicleSale.findFirst({
      where: {
        id: saleId,
        tenant_id: tenantId,
        site_id: { in: authorizedSiteIds },
        vehicle: {
          is: { tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
        },
      },
      include: { vehicle: true, financing: true },
    });
    if (!sale) {
      throw new NotFoundException({
        code: 'VEHICLE_SALE_NOT_FOUND',
        message: `Vehicle sale ${saleId} not found`,
      });
    }
    if (sale.status !== VehicleSaleStatus.DRAFT) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_SALE_EDIT_NOT_DRAFT',
        message: 'Only DRAFT sales can be updated',
      });
    }
    const tradeIn = sale.trade_in_purchase_id
      ? await this.prisma.vehiclePurchase.findFirst({
          where: {
            id: sale.trade_in_purchase_id,
            tenant_id: tenantId,
            site_id: { in: authorizedSiteIds },
          },
        })
      : null;
    return { sale, tradeIn };
  }

  private async recordAudit(
    tx: Prisma.TransactionClient,
    tenantId: string,
    saleId: string,
    snapshots: {
      before: Record<string, unknown> | null;
      after: Record<string, unknown> | null;
    },
  ) {
    const authUser = this.tenantContext.getAuthenticatedUser();
    const actor = authUser?.userId
      ? await tx.user.findFirst({
          where: {
            firebaseUid: authUser.userId,
            active_tenant_id: tenantId,
          },
          select: { id: true },
        })
      : null;

    await this.auditService.recordTenantMutation(
      {
        entityType: 'VehicleSale',
        entityId: saleId,
        action: AuditLogAction.UPDATE,
        actorUserId: actor?.id,
        source: this.requestContext.getSource() ?? 'API',
        before: snapshots.before,
        after: snapshots.after,
        diff: { trade_in: snapshots.after ?? snapshots.before },
      },
      tx,
    );
  }
}

/** Removes the trade-in of a draft that is being closed; returns what it was, for the audit log. */
export async function removeDraftTradeIn(
  tx: Prisma.TransactionClient,
  scope: { id: string; tenantId: string; siteId: string },
): Promise<Record<string, unknown> | null> {
  const purchase = await tx.vehiclePurchase.findFirst({
    where: {
      id: scope.id,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
    },
  });
  await deleteDraftTradeInPurchase(tx, scope);
  return purchase ? tradeInAuditSnapshot(purchase) : null;
}

/** Deletes the trade-in purchase of a draft sale; the sale must be unlinked first. */
export async function deleteDraftTradeInPurchase(
  tx: Prisma.TransactionClient,
  scope: { id: string; tenantId: string; siteId: string },
): Promise<void> {
  const deleted = await tx.vehiclePurchase.deleteMany({
    where: {
      id: scope.id,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      acquisition_kind: VehicleAcquisitionKind.TRADE_IN,
      status: VehiclePurchaseStatus.DRAFT,
    },
  });
  if (deleted.count !== 1) {
    throw new ConflictException({
      code: 'VEHICLE_SALE_TRADE_IN_CHANGED',
      message: TRADE_IN_CHANGED_MESSAGE,
    });
  }
}

function buildTradeInIdentity(
  dto: UpsertVehicleSaleTradeInDto,
  allowance: Prisma.Decimal,
) {
  return {
    vin: dto.vin,
    make: dto.make,
    model: dto.model,
    year: dto.year,
    mileage: dto.mileage ?? null,
    first_registration_date: dto.first_registration_date ?? null,
    plate: dto.plate ?? null,
    color: dto.color ?? null,
    agreed_condition: dto.agreed_condition?.trim() || null,
    valid_until: dto.valid_until ?? null,
    purchase_price: allowance,
  };
}

export function tradeInAuditSnapshot(purchase: {
  id: string;
  purchase_number: string;
  status: VehiclePurchaseStatus;
  vin: string | null;
  make: string;
  model: string;
  year: number;
  mileage: number | null;
  first_registration_date: Date | null;
  purchase_price: Prisma.Decimal;
  trade_in_actual_value?: Prisma.Decimal | null;
}): Record<string, unknown> {
  return {
    trade_in_purchase_id: purchase.id,
    purchase_number: purchase.purchase_number,
    status: purchase.status,
    vin: purchase.vin,
    make: purchase.make,
    model: purchase.model,
    year: purchase.year,
    mileage: purchase.mileage,
    first_registration_date:
      purchase.first_registration_date?.toISOString().slice(0, 10) ?? null,
    allowance: purchase.purchase_price.toFixed(2),
    actual_value: purchase.trade_in_actual_value?.toFixed(2) ?? null,
  };
}
