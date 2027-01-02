import { ConflictException, Injectable } from '@nestjs/common';
import { VehicleAcquisitionKind } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { VehicleLedgerService } from './vehicle-ledger.service.js';
import { assertPurchaseIdentityInput } from './vehicle-purchase.identity.js';
import * as ops from './vehicle-purchase.helpers.js';
import {
  assertNovaSite,
  containedNovaPatch,
  recordPurchaseNova,
} from './nova-status/vehicle-nova-status.helpers.js';
import { findAuditActorId } from './vehicle-sale.audit.js';
import { recordPurchasePickerl } from './vehicle-purchase.pickerl.js';
import type { CreateVehiclePurchaseDto } from './dto/create-vehicle-purchase.dto.js';
import type { PatchVehiclePurchaseDto } from './dto/patch-vehicle-purchase.dto.js';
import type { ClearedCustomFieldDto } from '../vehicle/dto/cleared-custom-field.dto.js';
import { withClearedCustomFields } from '../vehicle/vehicle-cleared-fields.js';

@Injectable()
export class VehiclePurchaseService {
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly siteContext: SiteContextService;
  private readonly ledger: VehicleLedgerService;

  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    siteContext: SiteContextService,
    ledger: VehicleLedgerService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.ledger = ledger;
  }

  private async currentScope() {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    return { tenantId, siteId };
  }

  async create(dto: CreateVehiclePurchaseDto) {
    assertPurchaseIdentityInput(dto);
    const { tenantId, siteId } = await this.currentScope();
    if (dto.contained_nova_amount != null) {
      await assertNovaSite(this.prisma, tenantId, siteId);
    }
    return ops.executeCreatePurchaseFlow({
      prisma: this.prisma,
      tenantId,
      siteId,
      dto,
    });
  }

  async checkVin(vin: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const vehicleId = await ops.findStockVehicleIdByVin(
      this.prisma,
      tenantId,
      vin,
    );
    // AUT-4697: the car the receipt would take into stock, so the page can list its parties.
    const knownVehicleId = await ops.findKnownVehicleIdByVin(
      this.prisma,
      tenantId,
      vin,
    );
    return { inStock: vehicleId !== null, vehicleId, knownVehicleId };
  }

  async findAll(page = 1, limit = 25, search?: string) {
    const { tenantId, siteId } = await this.currentScope();
    return ops.executeFindAllPurchases(
      this.prisma,
      tenantId,
      siteId,
      page,
      limit,
      search,
    );
  }

  async findOne(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    return ops.executeFindOnePurchase(
      this.prisma,
      tenantId,
      authorizedSiteIds,
      id,
    );
  }

  async updateDraft(id: string, dto: PatchVehiclePurchaseDto) {
    assertPurchaseIdentityInput(dto);
    const { tenantId, siteId } = await this.currentScope();
    const purchase = await this.findOne(id);
    assertNotTradeInKind(purchase.acquisition_kind, 'edited');
    const patch = await containedNovaPatch(
      this.prisma,
      tenantId,
      dto.siteId ?? dto.site_id ?? purchase.site_id ?? siteId,
      dto,
      purchase.contained_nova_amount,
    );
    return ops.executeDraftUpdateFlow({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId,
      siteId,
      id,
      purchase,
      dto: patch,
    });
  }

  async receive(
    id: string,
    confirmStockDataOverwrite?: boolean,
    keepPartyIds?: string[],
  ) {
    const { tenantId, siteId } = await this.currentScope();
    const cleared: ClearedCustomFieldDto[] = [];
    return this.prisma.$transaction(async (tx) => {
      const received = await ops.executeReceivePurchaseTx({
        tx,
        tenantId,
        siteId,
        id,
        confirmStockDataOverwrite,
        keepPartyIds,
        clearedCustomFields: cleared,
        appendLedger: (params) => this.ledger.append(params, tx),
      });
      // AUT-4568: informational only; the price, the cost basis and the margin VAT stay as they are.
      if (received.contained_nova_amount != null && received.vehicle_id) {
        await recordPurchaseNova({
          tx,
          tenantId,
          siteId,
          vehicleId: received.vehicle_id,
          purchaseId: received.id,
          amount: received.contained_nova_amount,
          userId: await findAuditActorId(tx, this.tenantContext, tenantId),
        });
      }
      if (received.pickerl_valid_until && received.vehicle_id) {
        await recordPurchasePickerl({
          tx,
          tenantId,
          vehicleId: received.vehicle_id,
          stickerMonth: received.pickerl_valid_until,
          purchaseId: received.id,
          purchaseNumber: received.purchase_number,
          receivedAt: new Date(),
          userId: this.tenantContext.getAuthenticatedUser()?.userId,
        });
      }
      return withClearedCustomFields(received, cleared);
    });
  }

  async cancel(id: string) {
    const { tenantId, siteId } = await this.currentScope();
    await this.assertNotTradeInById(tenantId, siteId, id, 'cancelled');
    await ops.executeCancelDraftPurchase(this.prisma, tenantId, siteId, id);
    return this.findOne(id);
  }

  async remove(id: string) {
    const { tenantId, siteId } = await this.currentScope();
    await this.assertNotTradeInById(tenantId, siteId, id, 'deleted');
    return ops.executeRemovePurchaseFlow(this.prisma, tenantId, siteId, id);
  }

  /** Missing rows fall through so the existing not-found and DRAFT-state errors still apply. */
  private async assertNotTradeInById(
    tenantId: string,
    siteId: string,
    id: string,
    action: TradeInGuardAction,
  ): Promise<void> {
    const purchase = await this.prisma.vehiclePurchase.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      select: { acquisition_kind: true },
    });
    assertNotTradeInKind(purchase?.acquisition_kind, action);
  }
}

type TradeInGuardAction = 'edited' | 'cancelled' | 'deleted';

/** Trade-in purchases belong to their vehicle sale: the sale sets, changes and removes them. */
function assertNotTradeInKind(
  acquisitionKind: VehicleAcquisitionKind | null | undefined,
  action: TradeInGuardAction,
): void {
  if (acquisitionKind === VehicleAcquisitionKind.TRADE_IN) {
    throw new ConflictException({
      code: 'VEHICLE_PURCHASE_TRADE_IN_MANAGED_BY_SALE',
      message: `Trade-in purchases cannot be ${action} here; change the trade-in on its vehicle sale instead`,
    });
  }
}
