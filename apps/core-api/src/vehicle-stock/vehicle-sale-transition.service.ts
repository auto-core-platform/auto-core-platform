import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  type CustomerType,
  VehicleSaleStatus,
  type VehiclePurchase,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertActiveTargetSiteMembership,
  lockSitesAndAssertActive,
} from '../site/document-retarget.helpers.js';
import { AuditService } from '../audit/audit.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { resolveDraftGarantie } from './vehicle-sale.warranty.js';
import type { CorrectGewaehrleistungSnapshotDto } from './dto/correct-gewaehrleistung-snapshot.dto.js';
import type { PatchVehicleSaleDto } from './dto/patch-vehicle-sale.dto.js';
import {
  SALE_STATE_CHANGED_MESSAGE,
  assertDraftTradeInCompatible,
  assertExpectedSaleSite,
  buildDraftUpdateData,
  taxCaseResetOnBuyerChange,
  buildDraftUpdateWhere,
} from './vehicle-sale.guards.js';
import {
  buildCorrectedWarrantyFacts,
  buildCorrectionAudit,
  buildCorrectionGuardWhere,
  buildDraftWarrantyFacts,
  computeSaleWarrantySnapshot,
  saleWarrantySeller,
} from './vehicle-sale.warranty.js';
import {
  contractFieldData,
  warrantyExclusionData,
} from './vehicle-sale.contract-fields.js';
import { findAuditActorId } from './vehicle-sale.audit.js';
import { assertBuyerIsNotDriver } from './financing/vehicle-sale-financing.errors.js';
import { VehicleSaleService } from './vehicle-sale.service.js';
import { syncLinesAfterDraftSave } from './lines/vehicle-sale-line.sync.js';

type DraftSaleForUpdate = Prisma.VehicleSaleGetPayload<{
  include: {
    vehicle: { include: { location: true } };
    financing: true;
    customer: { select: { type: true } };
    site: { select: { legal_entity: { select: { country_iso: true } } } };
  };
}>;

/** Moves an existing sale: edits a draft (including moving it to another site) and corrects an invoiced one. */
@Injectable()
export class VehicleSaleTransitionService {
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly siteContext: SiteContextService;
  private readonly sales: VehicleSaleService;
  private readonly auditService: AuditService;
  private readonly requestContext: RequestContextService;

  // Fields are assigned in the body rather than declared as parameter properties: cohesion analysis
  // otherwise counts the constructor as a separate component and flags the whole class as low-cohesion.
  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    siteContext: SiteContextService,
    sales: VehicleSaleService,
    auditService: AuditService,
    requestContext: RequestContextService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.sales = sales;
    this.auditService = auditService;
    this.requestContext = requestContext;
  }

  async updateDraft(id: string, dto: PatchVehicleSaleDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const sale = await this.findDraftSaleForUpdate(
      id,
      tenantId,
      authorizedSiteIds,
    );
    const tradeIn = await this.sales.findTradeInPurchase(
      sale.trade_in_purchase_id,
      tenantId,
      authorizedSiteIds,
    );
    assertDraftTradeInCompatible(sale, dto, tradeIn);
    assertExpectedSaleSite(sale, dto);

    const targetSiteId = dto.siteId ?? dto.site_id;
    const isRetargeting =
      targetSiteId !== undefined && targetSiteId !== sale.site_id;
    if (isRetargeting) {
      await this.assertRetargetAllowed(tenantId, sale, tradeIn, targetSiteId);
    }
    let buyer: { type: CustomerType } | undefined;
    if (dto.customer_id) {
      assertBuyerIsNotDriver(dto.customer_id, sale.financing);
      buyer = await this.sales.assertSellable(
        tenantId,
        sale.vehicle_id,
        dto.customer_id,
        undefined,
        {
          allowPreparation: true,
          driverId: sale.financing?.driver_customer_id,
        },
      );
    }

    // Autosave resends the stored seller; only a changed seller must be active.
    if (
      dto.seller_employee_id &&
      dto.seller_employee_id !== sale.seller_employee_id
    ) {
      await this.sales.assertSellerEmployee(tenantId, dto.seller_employee_id);
    }

    const warrantyFacts = buildDraftWarrantyFacts(sale, dto);
    const warrantySnapshot = computeSaleWarrantySnapshot(
      warrantyFacts,
      sale.vehicle?.first_registration_date ?? null,
      saleWarrantySeller(sale),
    );
    const warrantyFields = {
      ...resolveDraftGarantie(sale, dto),
      ...contractFieldData(dto),
      ...warrantyExclusionData({
        requested: dto.warranty_excluded,
        stored: sale.warranty_excluded,
        buyerType: buyer?.type ?? sale.customer?.type,
        buyerIsConsumer: warrantyFacts.buyer_is_consumer,
      }),
      ...warrantyFacts,
      ...warrantySnapshot,
    };
    // A retarget locks both sites: the trade-in-free sale must not move while another request writes it.
    const lockSiteIds = isRetargeting
      ? [sale.site_id, targetSiteId].filter((s): s is string => Boolean(s))
      : null;
    await this.persistDraftUpdate(
      tenantId,
      lockSiteIds,
      buildDraftUpdateWhere({ id, tenantId }, sale, dto, isRetargeting),
      {
        ...buildDraftUpdateData(
          dto,
          warrantyFields,
          targetSiteId,
          isRetargeting,
        ),
        ...taxCaseResetOnBuyerChange(sale, dto),
      },
      {
        tenantId,
        authorizedSiteIds,
        saleId: id,
        price: dto.sale_price,
        retargeted: isRetargeting,
      },
    );

    return this.sales.findOne(id);
  }

  async correctGewaehrleistungSnapshot(
    id: string,
    dto: CorrectGewaehrleistungSnapshotDto,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    await this.prisma.$transaction((tx) =>
      this.applyGewaehrleistungCorrection(tx, id, dto, {
        tenantId,
        authorizedSiteIds,
      }),
    );
    return this.sales.findOne(id);
  }

  /** Only an invoiced sale in the caller's site scope can have its warranty snapshot corrected. */
  private async findInvoicedSaleForCorrection(
    tx: Prisma.TransactionClient,
    id: string,
    scope: { tenantId: string; authorizedSiteIds: string[] },
  ) {
    const sale = await tx.vehicleSale.findFirst({
      where: {
        id,
        tenant_id: scope.tenantId,
        site_id: { in: scope.authorizedSiteIds },
        status: VehicleSaleStatus.INVOICED,
        vehicle: {
          is: {
            tenant_id: scope.tenantId,
            site_id: { in: scope.authorizedSiteIds },
          },
        },
      },
      include: {
        vehicle: true,
        site: { select: { legal_entity: { select: { country_iso: true } } } },
      },
    });
    if (!sale) {
      throw new NotFoundException({
        code: 'VEHICLE_SALE_NOT_FOUND',
        message: `Vehicle sale ${id} not found`,
      });
    }
    return sale;
  }

  private async applyGewaehrleistungCorrection(
    tx: Prisma.TransactionClient,
    id: string,
    dto: CorrectGewaehrleistungSnapshotDto,
    scope: { tenantId: string; authorizedSiteIds: string[] },
  ): Promise<void> {
    const sale = await this.findInvoicedSaleForCorrection(tx, id, scope);

    const warrantyFacts = buildCorrectedWarrantyFacts(sale, dto);
    const warrantySnapshot = computeSaleWarrantySnapshot(
      warrantyFacts,
      sale.vehicle.first_registration_date,
      saleWarrantySeller(sale),
    );
    const { before, after } = buildCorrectionAudit(
      sale,
      warrantyFacts,
      warrantySnapshot,
      dto.reason,
    );
    if (!after.reason) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_SALE_CORRECTION_REASON_REQUIRED',
        message: 'Ein Korrekturgrund ist erforderlich.',
      });
    }

    const updated = await tx.vehicleSale.updateMany({
      where: buildCorrectionGuardWhere(
        id,
        scope.tenantId,
        scope.authorizedSiteIds,
        sale,
      ),
      data: { ...warrantyFacts, ...warrantySnapshot },
    });
    if (updated.count !== 1) {
      throw new ConflictException({
        code: 'VEHICLE_SALE_STATE_CHANGED',
        message: SALE_STATE_CHANGED_MESSAGE,
      });
    }

    await this.auditService.recordTenantMutation(
      {
        entityType: 'VehicleSale',
        entityId: sale.id,
        action: AuditLogAction.UPDATE,
        actorUserId: await findAuditActorId(
          tx,
          this.tenantContext,
          scope.tenantId,
        ),
        source: this.requestContext.getSource() ?? 'API',
        before,
        after,
        diff: { reason: after.reason },
      },
      tx,
    );
  }

  private async findDraftSaleForUpdate(
    id: string,
    tenantId: string,
    authorizedSiteIds: string[],
  ): Promise<DraftSaleForUpdate> {
    const sale = await this.prisma.vehicleSale.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        site_id: { in: authorizedSiteIds },
        vehicle: {
          is: { tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
        },
      },
      include: {
        vehicle: { include: { location: true } },
        financing: true,
        customer: { select: { type: true } },
        site: { select: { legal_entity: { select: { country_iso: true } } } },
      },
    });
    if (!sale) {
      throw new NotFoundException({
        code: 'VEHICLE_SALE_NOT_FOUND',
        message: `Vehicle sale ${id} not found`,
      });
    }
    if (sale.status !== VehicleSaleStatus.DRAFT) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_SALE_EDIT_NOT_DRAFT',
        message: 'Only DRAFT sales can be updated',
      });
    }
    return sale;
  }

  /** A sale with a trade-in cannot move sites, and the vehicle must already sit on a lot of the target site. */
  private async assertRetargetAllowed(
    tenantId: string,
    sale: DraftSaleForUpdate,
    tradeIn: VehiclePurchase | null,
    targetSiteId: string,
  ): Promise<void> {
    // The trade-in purchase is site-owned and stays at the sale's site; moving the sale would strand it.
    if (tradeIn) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_SALE_SITE_CHANGE_HAS_TRADE_IN',
        message: 'Remove the trade-in before moving this sale to another site',
      });
    }
    await assertActiveTargetSiteMembership(
      this.prisma,
      this.tenantContext,
      tenantId,
      targetSiteId,
    );

    // Ruling 18: Parked vehicle's lot must already belong to target site; 422 otherwise
    if (
      !sale.vehicle?.location ||
      sale.vehicle.location.site_id !== targetSiteId
    ) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_SALE_VEHICLE_OTHER_SITE',
        message:
          'Vehicle is parked on another site; move the vehicle before retargeting sale',
      });
    }
  }

  private async persistDraftUpdate(
    tenantId: string,
    lockSiteIds: string[] | null,
    where: Prisma.VehicleSaleWhereInput,
    data: Prisma.VehicleSaleUncheckedUpdateManyInput,
    lines: Parameters<typeof syncLinesAfterDraftSave>[1],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (lockSiteIds) {
        await lockSitesAndAssertActive(tx, tenantId, lockSiteIds);
      }

      const updated = await tx.vehicleSale.updateMany({ where, data });
      if (updated.count === 0) {
        throw new ConflictException({
          code: 'VEHICLE_SALE_STATE_CHANGED',
          message: SALE_STATE_CHANGED_MESSAGE,
        });
      }
      await syncLinesAfterDraftSave(tx, lines);
    });
  }
}
