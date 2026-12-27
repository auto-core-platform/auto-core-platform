import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  VehiclePurchaseStatus,
  VehicleTaxScheme,
  type Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { AuditService } from '../audit/audit.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { findAuditActorId } from './vehicle-sale.audit.js';
import { assertPurchaseTaxAnswer, purchaseTaxScheme } from './vehicle-tax.js';
import type { ConfirmVehiclePurchaseTaxDto } from './dto/confirm-vehicle-purchase-tax.dto.js';

export const VEHICLE_PURCHASE_TAX_ALREADY_SET =
  'VEHICLE_PURCHASE_TAX_ALREADY_SET';

/**
 * AUT-3579: answers the tax type of a purchase that has none yet: stock received before the question
 * existed, or a trade-in, which the purchase form cannot edit. A stored answer of a received purchase
 * never changes, so standard-VAT stock cannot turn into margin stock.
 */
@Injectable()
export class VehiclePurchaseTaxService {
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly siteContext: SiteContextService;
  private readonly auditService: AuditService;
  private readonly requestContext: RequestContextService;

  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    siteContext: SiteContextService,
    auditService: AuditService,
    requestContext: RequestContextService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.auditService = auditService;
    this.requestContext = requestContext;
  }

  async confirm(id: string, dto: ConfirmVehiclePurchaseTaxDto) {
    const tenantId = await this.tenantContext.getTenantId();
    // A moved car keeps its purchase at the site that received it, so every authorized site counts.
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    return this.prisma.$transaction(async (tx) => {
      const purchase = await this.loadOpenPurchase(tx, id, tenantId, siteIds);
      const answer = {
        ...purchase,
        tax_basis: dto.tax_basis,
        seller_invoice_number:
          dto.seller_invoice_number ?? purchase.seller_invoice_number,
      };
      const taxBasis = assertPurchaseTaxAnswer({
        ...answer,
        customer_type: purchase.customer?.type ?? null,
      });
      const updated = await tx.vehiclePurchase.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          site_id: purchase.site_id,
          status: purchase.status,
          tax_basis: purchase.tax_basis,
        },
        data: {
          tax_basis: taxBasis,
          seller_invoice_number: answer.seller_invoice_number,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          code: 'VEHICLE_PURCHASE_CHANGED',
          message: 'Vehicle purchase changed; please retry',
        });
      }
      await this.applyToVehicle(
        tx,
        tenantId,
        purchase,
        purchaseTaxScheme(purchase.inventory_role, taxBasis),
      );
      await this.auditService.recordTenantMutation(
        {
          entityType: 'VehiclePurchase',
          entityId: id,
          action: AuditLogAction.UPDATE,
          actorUserId: await findAuditActorId(tx, this.tenantContext, tenantId),
          source: this.requestContext.getSource() ?? 'API',
          before: { tax_basis: purchase.tax_basis },
          after: { tax_basis: taxBasis },
          diff: { tax_basis: taxBasis },
        },
        tx,
      );
      return tx.vehiclePurchase.findFirst({
        where: { id, tenant_id: tenantId, site_id: purchase.site_id },
      });
    });
  }

  private async loadOpenPurchase(
    tx: Prisma.TransactionClient,
    id: string,
    tenantId: string,
    siteIds: readonly string[],
  ) {
    const purchase = await tx.vehiclePurchase.findFirst({
      where: { id, tenant_id: tenantId, site_id: { in: [...siteIds] } },
      include: {
        customer: { select: { type: true } },
        // The car's current stock cycle, at whichever site received it.
        vehicle: {
          select: {
            purchases: {
              where: {
                tenant_id: tenantId,
                status: VehiclePurchaseStatus.RECEIVED,
              },
              orderBy: [{ received_at: 'desc' }, { createdAt: 'desc' }],
              take: 1,
              select: { id: true },
            },
          },
        },
      },
    });
    if (!purchase) {
      throw new NotFoundException({
        code: 'VEHICLE_PURCHASE_NOT_FOUND',
        message: `Vehicle purchase ${id} not found`,
      });
    }
    const open =
      purchase.status === VehiclePurchaseStatus.DRAFT ||
      (purchase.status === VehiclePurchaseStatus.RECEIVED &&
        purchase.tax_basis === null);
    if (!open) {
      throw new ConflictException({
        code: VEHICLE_PURCHASE_TAX_ALREADY_SET,
        message: 'The tax type of this purchase cannot change anymore.',
      });
    }
    return purchase;
  }

  /**
   * The vehicle takes the answer of its current purchase only: an earlier one, answered after the car was bought
   * back, leaves the new stock cycle as it is. A sold car takes it too, as a take-back after a credit note returns
   * it to stock. A standard-VAT vehicle stays one.
   */
  private async applyToVehicle(
    tx: Prisma.TransactionClient,
    tenantId: string,
    purchase: {
      id: string;
      status: VehiclePurchaseStatus;
      vehicle_id: string | null;
      vehicle: { purchases: { id: string }[] } | null;
    },
    taxScheme: VehicleTaxScheme,
  ): Promise<void> {
    if (
      purchase.status !== VehiclePurchaseStatus.RECEIVED ||
      !purchase.vehicle_id ||
      purchase.vehicle?.purchases[0]?.id !== purchase.id
    ) {
      return;
    }
    await tx.vehicle.updateMany({
      where: {
        id: purchase.vehicle_id,
        tenant_id: tenantId,
        OR: [{ tax_scheme: null }, { tax_scheme: VehicleTaxScheme.MARGIN }],
      },
      data: { tax_scheme: taxScheme },
    });
  }
}
