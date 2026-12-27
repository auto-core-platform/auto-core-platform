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
  VehicleLedgerEntryType,
  VehiclePurchaseStatus,
  type Vehicle,
  type VehicleLedgerEntry,
  type VehiclePurchase,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  assertPersistedSiteId,
  lockSitesAndAssertActive,
} from '../site/document-retarget.helpers.js';
import { costBasisOfCurrentCycle } from './vehicle-cost.js';
import { VehicleLedgerService } from './vehicle-ledger.service.js';
import { isDealerStock } from './vehicle-in-stock.js';
import { findAuditActorId } from './vehicle-sale.audit.js';
import { loadSiteVatRate } from './vehicle-sale-vat.js';
import { deductibleInputVat } from './vehicle-tax.js';

export const OPENING_PRICE_ERRORS = {
  notPending: 'VEHICLE_PURCHASE_PRICE_NOT_PENDING',
  negativeBasis: 'VEHICLE_PURCHASE_PRICE_BELOW_REDUCTIONS',
} as const;

function notPending(): ConflictException {
  return new ConflictException({
    code: OPENING_PRICE_ERRORS.notPending,
    message: 'No purchase price is missing on this purchase.',
  });
}

function inOpeningCycle(purchase: VehiclePurchase, vehicle: Vehicle): boolean {
  return (
    purchase.acquisition_kind === VehicleAcquisitionKind.OPENING_BALANCE &&
    isDealerStock(vehicle) &&
    vehicle.stock_received_at?.getTime() === purchase.received_at?.getTime()
  );
}

/** Adds the price of a car that was imported without one (AUT-4384), exactly once. */
@Injectable()
export class VehiclePurchaseOpeningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly ledger: VehicleLedgerService,
    private readonly auditService: AuditService,
    private readonly requestContext: RequestContextService,
  ) {}

  /** The import job of an opening purchase, for the purchase page. */
  async findImport(purchaseId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const mapping = await this.prisma.externalIdMapping.findFirst({
      where: {
        tenant_id: tenantId,
        entity_type: 'VEHICLE_STOCK_OPENING',
        entity_id: purchaseId,
      },
      select: { first_seen_import_job_id: true },
    });
    if (!mapping?.first_seen_import_job_id) return null;
    const job = await this.prisma.importJob.findFirst({
      where: { id: mapping.first_seen_import_job_id, tenant_id: tenantId },
      select: { id: true, file_name: true, appliedAt: true },
    });
    return job
      ? { job_id: job.id, file_name: job.file_name, applied_at: job.appliedAt }
      : null;
  }

  async addPrice(id: string, purchasePrice: number) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const price = new Prisma.Decimal(purchasePrice.toFixed(2));
    return this.prisma.$transaction(async (tx) => {
      const scope = { id, tenantId, siteId };
      const { purchase, vehicle } = await this.loadUnpriced(tx, scope);
      await this.storePrice(tx, purchase, price);
      await this.assertBasisNotNegative(tx, purchase, vehicle, price);
      await this.ledger.append(
        {
          vehicleId: vehicle.id,
          entryType: VehicleLedgerEntryType.PURCHASE,
          amount: price,
          vehiclePurchaseId: id,
          createdAt: purchase.createdAt,
        },
        tx,
      );
      await tx.vehicle.updateMany({
        where: { id: vehicle.id, tenant_id: tenantId },
        data: { stock_cost_basis: { increment: price } },
      });
      await this.recordPrice(tx, purchase, price);
      return { id, purchase_price: price.toFixed(2) };
    });
  }

  /** The opening purchase of the active site whose car is still unsold in its stock cycle. */
  private async loadUnpriced(
    tx: Prisma.TransactionClient,
    scope: { id: string; tenantId: string; siteId: string },
  ) {
    const purchase = await tx.vehiclePurchase.findFirst({
      where: {
        id: scope.id,
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
      },
      include: { vehicle: { include: { ledger_entries: true } } },
    });
    if (!purchase) {
      throw new NotFoundException({
        code: 'VEHICLE_PURCHASE_NOT_FOUND',
        message: `Vehicle purchase ${scope.id} not found`,
      });
    }
    await lockSitesAndAssertActive(tx, scope.tenantId, [
      assertPersistedSiteId(
        purchase.site_id,
        'Vehicle purchase site ownership is required',
      ),
    ]);
    const { vehicle } = purchase;
    if (!vehicle || !inOpeningCycle(purchase, vehicle)) throw notPending();
    return { purchase, vehicle };
  }

  /** The guarded update books the price once, whatever two requests do. */
  private async storePrice(
    tx: Prisma.TransactionClient,
    purchase: VehiclePurchase,
    price: Prisma.Decimal,
  ): Promise<void> {
    const updated = await tx.vehiclePurchase.updateMany({
      where: {
        id: purchase.id,
        tenant_id: purchase.tenant_id,
        status: VehiclePurchaseStatus.RECEIVED,
        purchase_price: 0,
      },
      data: { purchase_price: price },
    });
    if (updated.count !== 1) throw notPending();
  }

  private async assertBasisNotNegative(
    tx: Prisma.TransactionClient,
    purchase: VehiclePurchase,
    vehicle: { ledger_entries: VehicleLedgerEntry[] },
    price: Prisma.Decimal,
  ): Promise<void> {
    const rate = await loadSiteVatRate(
      tx,
      purchase.tenant_id,
      purchase.site_id!,
    );
    const netBasis = price
      .sub(deductibleInputVat(price, purchase.tax_basis, rate))
      .add(costBasisOfCurrentCycle(vehicle.ledger_entries));
    if (netBasis.lt(0)) {
      throw new UnprocessableEntityException({
        code: OPENING_PRICE_ERRORS.negativeBasis,
        message: 'The booked reductions are higher than this price.',
      });
    }
  }

  private async recordPrice(
    tx: Prisma.TransactionClient,
    purchase: VehiclePurchase,
    price: Prisma.Decimal,
  ): Promise<void> {
    await this.auditService.recordTenantMutation(
      {
        entityType: 'VehiclePurchase',
        entityId: purchase.id,
        action: AuditLogAction.UPDATE,
        actorUserId: await findAuditActorId(
          tx,
          this.tenantContext,
          purchase.tenant_id,
        ),
        source: this.requestContext.getSource() ?? 'API',
        before: { purchase_price: purchase.purchase_price.toFixed(2) },
        after: { purchase_price: price.toFixed(2) },
        diff: { purchase_price: price.toFixed(2) },
      },
      tx,
    );
  }
}
