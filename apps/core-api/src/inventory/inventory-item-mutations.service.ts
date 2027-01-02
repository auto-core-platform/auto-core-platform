import { assertInventoryUnit } from './inventory-unit.js';
import { assertUnitChangeAllowed } from './catalog-item-unit-lock.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  revisionWhere,
  toRevisionError,
} from './catalog-item-revision-guard.js';
import { assertStockQuantityWithinLimit } from './stock-quantity-limit.js';
import { claimReceiptKey } from '../purchase/purchase-receipt-idempotency.helpers.js';
import {
  assertItemDeliveryNoteNotBooked,
  lockDeliveryNote,
} from './delivery-note-duplicate.js';
import { lockCreditNoteStockReturn } from '../credit-notes/credit-note-stock-return.js';
import {
  findSkuConflict,
  isUniqueViolation,
  skuTakenError,
} from './catalog-item-sku.js';
import {
  assertItemNumbersAllowed,
  itemNumbersData,
  normalizeItemNumbers,
  toOemNumberList,
  type ItemNumbers,
} from './catalog-item-numbers.js';
import {
  stockLevelSiteId,
  writeStockLevelAt,
} from './catalog-item-stock-level.js';
import {
  AuditLogAction,
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  StockAdjustmentReason,
  StockAdjustmentValueSource,
  TransactionType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  PermissionResolver,
  legacyAccessOfRole,
  type EffectiveAccess,
} from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertCanBookOpeningStock,
  assertCanMutateInventoryStock,
  inventoryMutationForbidden,
} from './inventory-access.guards.js';
import { assertStockQuantityValid } from './stock-quantity-unit.js';
import {
  computeExtendedValue,
  roundUnitCost,
} from './inventory-valuation.math.js';
import { resolveAutomaticUnitCost } from './automatic-unit-cost.js';
import { InventoryValuationService } from './inventory-valuation.service.js';
import {
  LedgerService,
  STOCK_ENABLED_LOCATION_TYPES,
} from './ledger.service.js';
import { AdjustInventoryStockDto } from './dto/adjust-inventory-stock.dto.js';
import { CreateInventoryItemDto } from './dto/create-inventory-item.dto.js';
import { InventoryService } from './inventory.service.js';
import { ReceiveInventoryStockDto } from './dto/receive-inventory-stock.dto.js';
import { UpdateInventoryItemDto } from './dto/update-inventory-item.dto.js';
import { toCatalogItemResponseDto } from './catalog-item-response.mapper.js';
import {
  MANUAL_ADJUSTMENT_REFERENCE,
  MANUAL_ADJUSTMENT_REVERSAL_REFERENCE,
} from './revalue-unvalued-adjustments.plan.js';
import {
  MANUAL_RECEIPT_REVERSAL_REFERENCE,
  assertManualReceiptReversible,
  assertReservationsStillCovered,
} from './manual-receipt-reversal.js';
import type {
  AdjustmentValuationResponseDto,
  InventoryTransactionResponseDto,
} from './dto/inventory-response.dto.js';
import { assertManualBookingLocation } from './picking-managed-location.js';

import Decimal = Prisma.Decimal;

const MANUAL_RECEIPT_REFERENCE = 'manual-receipt';

const INVENTORY_RECEIPT_IDEMPOTENCY_SCOPE = 'inventory.receive';

/** Unchanged values are not checked again, so an old duplicate or circle does not block other edits. */
function changedItemNumbers(
  existing: { ean: string | null; superseded_by_id: string | null },
  numbers: ItemNumbers,
): ItemNumbers {
  return {
    ...(numbers.ean === existing.ean ? {} : { ean: numbers.ean }),
    ...(numbers.superseded_by_id === existing.superseded_by_id
      ? {}
      : { superseded_by_id: numbers.superseded_by_id }),
  };
}

function auditItemNumbers(item: {
  ean: string | null;
  oem_numbers: Prisma.JsonValue;
  superseded_by_id: string | null;
}) {
  return {
    ean: item.ean,
    oem_numbers: toOemNumberList(item.oem_numbers),
    superseded_by_id: item.superseded_by_id,
  };
}

@Injectable()
export class InventoryItemMutationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerService: LedgerService,
    private readonly auditService: AuditService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly valuationService: InventoryValuationService,
    private readonly inventoryService: InventoryService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  /**
   * Creates the catalog item and books its opening stock in one transaction (same ledger path as `receiveStock`).
   * Needs the stock-mutation right; without `initial_stock` the plain create path is used by the controller.
   */
  async createItemWithInitialStock(
    dto: CreateInventoryItemDto & {
      initial_stock: { locationId: string; quantity: number };
    },
  ) {
    assertCanBookOpeningStock(this.tenantContext.getAuthenticatedUser()?.role);
    assertStockQuantityWithinLimit(dto.initial_stock.quantity);
    const { initial_stock: initialStock, ...itemData } = dto;
    assertStockQuantityValid({
      unit: itemData.unit,
      quantity: initialStock.quantity,
    });
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    return await this.prisma.$transaction(async (tx) => {
      await assertManualBookingLocation(
        tx,
        tenantId,
        initialStock.locationId,
        authorizedSiteIds,
      );
      const created = await this.inventoryService.createItem(itemData, tx);
      await this.ledgerService.recordTransactions(
        [
          {
            itemId: created.id,
            locationId: initialStock.locationId,
            quantity: initialStock.quantity,
            type: TransactionType.PURCHASE_RECEIPT,
            referenceId: MANUAL_RECEIPT_REFERENCE,
            costBasis: itemData.cost_price,
          },
        ],
        tx,
      );
      await this.auditService.recordTenantMutation(
        {
          entityType: 'CATALOG_ITEM',
          entityId: created.id,
          action: AuditLogAction.UPDATE,
          source: 'inventory.manual_receive',
          after: {
            locationId: initialStock.locationId,
            quantity: initialStock.quantity,
            transactionType: TransactionType.PURCHASE_RECEIPT,
            referenceId: MANUAL_RECEIPT_REFERENCE,
            unitCostEntered: null,
          },
        },
        tx,
      );
      return created;
    });
  }

  /**
   * With an `idempotencyKey` the same request books once. A delivery note number that is already booked for the
   * part is refused until the caller confirms it (AUT-3133).
   */
  async receiveStock(
    itemId: string,
    dto: ReceiveInventoryStockDto,
    idempotencyKey?: string,
  ) {
    assertStockQuantityWithinLimit(dto.quantity);
    const tenantId = await this.tenantContext.getTenantId();
    // By permission, not role name: a custom role may receive without adjusting (ADR-0034, AUT-870).
    const access = await this.resolveMemberAccess(tenantId);
    if (!access.permissions.has('stock.receive')) {
      throw inventoryMutationForbidden();
    }
    const item = await this.requireCatalogItem(tenantId, itemId);
    assertStockQuantityValid({ unit: item.unit, quantity: dto.quantity });
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();

    await this.prisma.$transaction(async (tx) => {
      await assertManualBookingLocation(
        tx,
        tenantId,
        dto.locationId,
        authorizedSiteIds,
      );
      const fresh = await this.claimAndGuardReceipt(tx, dto, {
        tenantId,
        itemId,
        siteIds: authorizedSiteIds,
        idempotencyKey,
      });
      if (!fresh) return;
      const referenceId = dto.creditNoteId
        ? await lockCreditNoteStockReturn(tx, {
            tenantId,
            creditNoteId: dto.creditNoteId,
            itemId,
            quantity: dto.quantity,
            authorizedSiteIds,
          })
        : dto.reference || MANUAL_RECEIPT_REFERENCE;
      // Same automatic value the receive dialog previews (average, else last EK).
      let costBasis: number | null = dto.unitCost ?? null;
      // Marks an automatically valued receipt: its cost is no purchase price (AUT-3145).
      let valueSource: StockAdjustmentValueSource | null = null;
      if (dto.unitCost === undefined) {
        const legalEntityId = await this.resolveLegalEntityForLocation(
          tx,
          tenantId,
          dto.locationId,
          authorizedSiteIds,
        );
        const auto = await this.resolveAutomaticAdjustmentCost(
          tx,
          tenantId,
          legalEntityId,
          itemId,
        );
        costBasis = auto.unitCost ? auto.unitCost.toNumber() : null;
        valueSource = auto.valueSource;
      }
      await this.ledgerService.recordTransactions(
        [
          {
            itemId,
            locationId: dto.locationId,
            quantity: dto.quantity,
            type: TransactionType.PURCHASE_RECEIPT,
            referenceId,
            costBasis,
            ...(valueSource ? { valueSource } : {}),
          },
        ],
        tx,
      );

      await this.auditService.recordTenantMutation(
        {
          entityType: 'CATALOG_ITEM',
          entityId: itemId,
          action: AuditLogAction.UPDATE,
          source: 'inventory.manual_receive',
          after: {
            locationId: dto.locationId,
            quantity: dto.quantity,
            transactionType: TransactionType.PURCHASE_RECEIPT,
            referenceId,
            unitCostEntered: dto.unitCost ?? null,
          },
        },
        tx,
      );
    });
  }

  /**
   * False when the request key has already booked. Refuses an unconfirmed delivery note number that is already
   * booked for the part (AUT-3133).
   */
  private async claimAndGuardReceipt(
    tx: Prisma.TransactionClient,
    dto: ReceiveInventoryStockDto,
    scope: {
      tenantId: string;
      itemId: string;
      siteIds: string[];
      idempotencyKey: string | undefined;
    },
  ): Promise<boolean> {
    const { tenantId, itemId, siteIds, idempotencyKey } = scope;
    const { confirmDuplicateDeliveryNote, ...content } = dto;
    if (idempotencyKey !== undefined) {
      const fresh = await claimReceiptKey(
        tx,
        tenantId,
        itemId,
        { key: idempotencyKey, content },
        INVENTORY_RECEIPT_IDEMPOTENCY_SCOPE,
      );
      if (!fresh) return false;
    }
    const reference = dto.creditNoteId ? undefined : dto.reference;
    if (!reference) return true;
    await lockDeliveryNote(tx, tenantId, reference);
    if (!confirmDuplicateDeliveryNote) {
      await assertItemDeliveryNoteNotBooked(tx, {
        tenantId,
        siteIds,
        itemId,
        reference,
      });
    }
    return true;
  }

  async getAdjustmentValuation(
    itemId: string,
    locationId: string,
  ): Promise<AdjustmentValuationResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const access = await this.resolveMemberAccess(tenantId);
    if (!access.permissions.has('stock.adjust')) {
      throw inventoryMutationForbidden();
    }

    await this.requireCatalogItem(tenantId, itemId);
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const legalEntityId = await this.resolveLegalEntityForLocation(
      this.prisma,
      tenantId,
      locationId,
      authorizedSiteIds,
    );

    const resolved = await this.resolveAutomaticAdjustmentCost(
      this.prisma,
      tenantId,
      legalEntityId,
      itemId,
    );

    const stock = await this.findBinStock(
      this.prisma,
      tenantId,
      itemId,
      locationId,
      authorizedSiteIds,
    );

    return {
      quantityOnHand: new Decimal(stock?.quantity_on_hand ?? 0).toString(),
      unitCost: resolved.unitCost ? resolved.unitCost.toString() : null,
      valueSource: resolved.valueSource ?? StockAdjustmentValueSource.MANUAL,
      canOverrideValue: access.permissions.has('stock.adjust.override_value'),
    };
  }

  async adjustStock(itemId: string, dto: AdjustInventoryStockDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const access = await this.resolveMemberAccess(tenantId);
    if (!access.permissions.has('stock.adjust')) {
      throw inventoryMutationForbidden();
    }
    const isCount = this.assertAdjustmentMode(dto);
    if (!isCount && dto.quantity === 0) {
      throw this.zeroAdjustment();
    }
    const trimmedNote = dto.note?.trim() || null;
    if (dto.reason === StockAdjustmentReason.OTHER && !trimmedNote) {
      throw new BadRequestException(
        'A note is required when adjustment reason is OTHER.',
      );
    }

    const adjustItem = await this.requireCatalogItem(tenantId, itemId);
    // A count is checked on the counted quantity, so a whole count can repair fractional stock.
    assertStockQuantityValid({
      unit: adjustItem.unit,
      quantity: (isCount ? dto.countedQuantity : dto.quantity) as number,
    });
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const createdByUserId = await this.resolveInternalUserId();

    await this.prisma.$transaction(async (tx) => {
      await assertManualBookingLocation(
        tx,
        tenantId,
        dto.locationId,
        authorizedSiteIds,
      );
      const legalEntityId = await this.resolveLegalEntityForLocation(
        tx,
        tenantId,
        dto.locationId,
        authorizedSiteIds,
      );
      const quantity = isCount
        ? await this.resolveCountedDelta(
            tx,
            tenantId,
            itemId,
            dto,
            authorizedSiteIds,
          )
        : (dto.quantity as number);
      await this.assertAdjustmentKeepsStockNonNegative(
        tx,
        tenantId,
        itemId,
        dto.locationId,
        quantity,
        authorizedSiteIds,
      );
      const auto = await this.resolveAutomaticAdjustmentCost(
        tx,
        tenantId,
        legalEntityId,
        itemId,
      );

      const { unitCost, valueSource, overrideReason } =
        this.resolveAdjustmentCostAndSource(dto, auto, access);

      await this.ledgerService.recordTransactions(
        [
          {
            itemId,
            locationId: dto.locationId,
            quantity,
            type: TransactionType.ADJUSTMENT,
            referenceId: MANUAL_ADJUSTMENT_REFERENCE,
            costBasis: unitCost,
            reason: dto.reason,
            note: trimmedNote,
            valueSource,
            overrideReason,
            createdByUserId,
          },
        ],
        tx,
      );
      if (isCount) {
        await this.assertCountedQuantityHolds(
          tx,
          tenantId,
          itemId,
          dto,
          authorizedSiteIds,
        );
      }

      await this.auditService.recordTenantMutation(
        {
          entityType: 'CATALOG_ITEM',
          entityId: itemId,
          action: AuditLogAction.UPDATE,
          source: 'inventory.adjustment',
          after: {
            locationId: dto.locationId,
            quantity,
            ...(isCount
              ? {
                  countedQuantity: dto.countedQuantity,
                  expectedQuantity: dto.expectedQuantity,
                }
              : {}),
            reason: dto.reason,
            note: trimmedNote,
            unitCost: unitCost.toString(),
            valueSource,
            overrideReason,
            transactionType: TransactionType.ADJUSTMENT,
          },
        },
        tx,
      );
    });
  }

  async reverseTransaction(
    transactionId: string,
  ): Promise<InventoryTransactionResponseDto> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const access = await this.resolveMemberAccess(tenantId);
    if (!access.permissions.has('stock.adjust')) {
      throw inventoryMutationForbidden();
    }

    const createdByUserId = await this.resolveInternalUserId();

    return await this.prisma.$transaction(async (tx) => {
      const original = await tx.inventoryTransaction.findFirst({
        where: { id: transactionId, tenant_id: tenantId, site_id: siteId },
        include: {
          reversed_by: { select: { id: true } },
        },
      });
      if (!original) {
        throw new NotFoundException(
          `Inventory transaction ${transactionId} not found`,
        );
      }
      const isReceipt = await this.assertReversible(tx, tenantId, original);
      const counterBooking = isReceipt
        ? {
            referenceId: MANUAL_RECEIPT_REVERSAL_REFERENCE,
            source: 'inventory.receipt_reversal',
          }
        : {
            referenceId: MANUAL_ADJUSTMENT_REVERSAL_REFERENCE,
            source: 'inventory.adjustment_reversal',
          };

      const oppositeQty = new Decimal(original.quantity).neg();

      await this.ledgerService.recordTransactions(
        [
          {
            itemId: original.item_id,
            locationId: original.location_id,
            quantity: oppositeQty,
            type: original.type,
            referenceId: counterBooking.referenceId,
            receiptReversal: isReceipt,
            costBasis: original.cost_basis,
            reason: original.reason,
            note: original.note,
            valueSource: original.value_source,
            overrideReason: original.override_reason,
            createdByUserId,
            reversalOfTransactionId: original.id,
          },
        ],
        tx,
      );
      if (isReceipt) {
        await assertReservationsStillCovered(tx, tenantId, original);
      }

      const reversal = await tx.inventoryTransaction.findFirstOrThrow({
        where: {
          tenant_id: tenantId,
          reversal_of_transaction_id: original.id,
        },
        include: {
          item: { select: { sku: true, name: true, unit: true } },
          location: { select: { name: true, code: true } },
        },
      });

      await this.auditService.recordTenantMutation(
        {
          entityType: 'CATALOG_ITEM',
          entityId: original.item_id,
          action: AuditLogAction.UPDATE,
          source: counterBooking.source,
          after: {
            originalTransactionId: original.id,
            reversalTransactionId: reversal.id,
            locationId: original.location_id,
            quantity: reversal.quantity.toString(),
            costBasis: reversal.cost_basis?.toString() ?? null,
          },
        },
        tx,
      );

      return {
        id: reversal.id,
        quantity: reversal.quantity.toString(),
        type: reversal.type,
        reference_id: reversal.reference_id,
        cost_basis: reversal.cost_basis?.toString() ?? null,
        extended_value:
          reversal.cost_basis !== null
            ? computeExtendedValue(
                reversal.quantity,
                reversal.cost_basis,
              ).toString()
            : null,
        reason: reversal.reason,
        note: reversal.note,
        value_source: reversal.value_source,
        override_reason: reversal.override_reason,
        created_by_user_id: reversal.created_by_user_id,
        reversal_of_transaction_id: reversal.reversal_of_transaction_id,
        reversed_by_transaction_id: null,
        createdAt: reversal.createdAt,
        item: reversal.item,
        location: reversal.location,
      };
    });
  }

  /** Adjustments and manual receipts, once each; returns whether the booking is a receipt. */
  private async assertReversible(
    tx: Prisma.TransactionClient,
    tenantId: string,
    original: Parameters<typeof assertManualReceiptReversible>[3] & {
      reversal_of_transaction_id: string | null;
      reversed_by: ReadonlyArray<{ id: string }>;
    },
  ): Promise<boolean> {
    const isReceipt = original.type === TransactionType.PURCHASE_RECEIPT;
    if (!isReceipt && original.type !== TransactionType.ADJUSTMENT) {
      throw new BadRequestException(
        'Only stock adjustments and manual receipts can be reversed.',
      );
    }
    if (original.reversal_of_transaction_id !== null) {
      throw new BadRequestException(
        'A reversal transaction cannot be reversed.',
      );
    }
    if (original.reversed_by.length > 0) {
      throw new ConflictException('This booking has already been reversed.');
    }
    if (isReceipt) {
      await assertManualReceiptReversible(
        tx,
        this.valuationService,
        tenantId,
        original,
      );
    }
    return isReceipt;
  }

  async updateItem(itemId: string, dto: UpdateInventoryItemDto) {
    assertCanMutateInventoryStock(
      this.tenantContext.getAuthenticatedUser()?.role,
    );
    const unit =
      dto.unit === undefined ? undefined : assertInventoryUnit(dto.unit);
    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.requireCatalogItem(tenantId, itemId);

    if (dto.brandId) {
      const brand = await this.prisma.brand.findFirst({
        where: { id: dto.brandId, tenant_id: tenantId },
      });
      if (!brand) {
        throw new BadRequestException(
          `Brand with ID ${dto.brandId} does not exist`,
        );
      }
    }

    if (dto.revenue_group_id) {
      const group = await this.prisma.revenueGroup.findFirst({
        where: {
          id: dto.revenue_group_id,
          tenant_id: tenantId,
          // A deactivated group stays on the articles that already use it but cannot be newly assigned.
          ...(dto.revenue_group_id === existing.revenue_group_id
            ? {}
            : { is_active: true }),
        },
        select: { id: true },
      });
      if (!group) {
        throw new BadRequestException(
          `Revenue group with ID ${dto.revenue_group_id} not found or belongs to another tenant`,
        );
      }
    }

    const sku = dto.sku.trim();
    if (await findSkuConflict(this.prisma, tenantId, sku, itemId)) {
      throw skuTakenError(sku);
    }

    const before = {
      sku: existing.sku,
      name: existing.name,
      cost_price: existing.cost_price,
      retail_price: existing.retail_price,
      brand_id: existing.brand_id,
      revenue_group_id: existing.revenue_group_id,
      unit: existing.unit,
      ...auditItemNumbers(existing),
    };
    const numbers = normalizeItemNumbers(dto);
    const siteId = await stockLevelSiteId(dto, () =>
      this.siteContext.getSiteId(),
    );

    return await this.prisma
      .$transaction(async (tx) => {
        await assertUnitChangeAllowed(
          tx,
          tenantId,
          itemId,
          existing.unit,
          unit,
        );
        await assertItemNumbersAllowed(
          tx,
          tenantId,
          itemId,
          changedItemNumbers(existing, numbers),
        );
        const updated = await tx.catalogItem.update({
          where: {
            id: itemId,
            tenant_id: tenantId,
            ...revisionWhere(dto.revision),
          },
          data: {
            sku,
            name: dto.name,
            cost_price: dto.cost_price,
            retail_price: dto.retail_price,
            brand_id: dto.brandId ?? null,
            ...(dto.revenue_group_id === undefined
              ? {}
              : { revenue_group_id: dto.revenue_group_id }),
            ...(unit === undefined ? {} : { unit }),
            is_exchange_part: dto.is_exchange_part,
            core_charge_net: dto.core_charge_net,
            is_starter_battery: dto.is_starter_battery,
            ...itemNumbersData(numbers),
          },
        });

        const level = await writeStockLevelAt(
          tx,
          { tenantId, siteId, itemId },
          dto,
          updated,
        );

        await this.auditService.recordTenantMutation(
          {
            entityType: 'CATALOG_ITEM',
            entityId: itemId,
            action: AuditLogAction.UPDATE,
            source: 'inventory.item_edit',
            before: { ...before, ...level.before },
            after: {
              ...level.after,
              sku: updated.sku,
              name: updated.name,
              cost_price: updated.cost_price,
              retail_price: updated.retail_price,
              brand_id: updated.brand_id,
              revenue_group_id: updated.revenue_group_id,
              unit: updated.unit,
              ...auditItemNumbers(updated),
            },
          },
          tx,
        );

        return toCatalogItemResponseDto(updated);
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw skuTakenError(sku);
        throw toRevisionError(error, dto.revision);
      });
  }

  private resolveAdjustmentCostAndSource(
    dto: AdjustInventoryStockDto,
    auto: {
      unitCost: Decimal | null;
      valueSource: StockAdjustmentValueSource | null;
    },
    access: EffectiveAccess,
  ): {
    unitCost: Decimal;
    valueSource: StockAdjustmentValueSource;
    overrideReason: string | null;
  } {
    if (dto.unitCost !== undefined) {
      const submittedCost = roundUnitCost(new Decimal(dto.unitCost));
      const trimmedOverride = dto.overrideReason?.trim() || null;
      if (
        auto.unitCost === null ||
        !submittedCost.equals(auto.unitCost) ||
        Boolean(trimmedOverride)
      ) {
        if (!access.permissions.has('stock.adjust.override_value')) {
          throw new ForbiddenException(
            'Missing permission stock.adjust.override_value to set a manual adjustment value.',
          );
        }
        if (!trimmedOverride) {
          throw new BadRequestException(
            'overrideReason is required when overriding the adjustment value.',
          );
        }
        return {
          unitCost: submittedCost,
          valueSource: StockAdjustmentValueSource.MANUAL,
          overrideReason: trimmedOverride,
        };
      }

      return {
        unitCost: auto.unitCost,
        valueSource: auto.valueSource!,
        overrideReason: null,
      };
    }

    if (auto.unitCost === null || auto.valueSource === null) {
      throw new BadRequestException(
        'Unit cost is required when no valuation or last purchase cost exists.',
      );
    }

    return {
      unitCost: auto.unitCost,
      valueSource: auto.valueSource,
      overrideReason: null,
    };
  }

  /** AUT-1048 automatic unit cost: current average (AVG), else last EK (LAST_EK), else null. Shared with AUT-1050. */
  async resolveAutomaticAdjustmentCost(
    tx: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    legalEntityId: string,
    itemId: string,
  ): Promise<{
    unitCost: Decimal | null;
    valueSource: StockAdjustmentValueSource | null;
  }> {
    return resolveAutomaticUnitCost(
      tx,
      this.valuationService,
      tenantId,
      legalEntityId,
      itemId,
    );
  }

  private async resolveLegalEntityForLocation(
    tx: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    locationId: string,
    authorizedSiteIds: readonly string[],
  ): Promise<string> {
    const location = await tx.storageLocation.findFirst({
      where: {
        tenant_id: tenantId,
        id: locationId,
        site_id: { in: [...authorizedSiteIds] },
      },
      select: { id: true, site_id: true, type: true, name: true },
    });
    if (!location) {
      throw new BadRequestException(`Location ${locationId} not found`);
    }
    if (!STOCK_ENABLED_LOCATION_TYPES.has(location.type)) {
      throw new BadRequestException({
        code: 'STOCK_LOCATION_NOT_STOCKABLE',
        message: 'Stock can only be stored in a storage bin.',
      });
    }
    const site = await tx.site.findFirst({
      where: { tenant_id: tenantId, id: location.site_id },
      select: { legal_entity_id: true },
    });
    if (!site?.legal_entity_id) {
      throw new BadRequestException(
        `Site ${location.site_id} is missing a legal entity`,
      );
    }
    return site.legal_entity_id;
  }

  /** Exactly one of `quantity` (signed delta) or `countedQuantity` + `expectedQuantity` (count mode). */
  private assertAdjustmentMode(dto: AdjustInventoryStockDto): boolean {
    for (const value of [dto.quantity, dto.countedQuantity]) {
      if (value !== undefined) assertStockQuantityWithinLimit(value);
    }
    const isCount = dto.countedQuantity !== undefined;
    const isDelta = dto.quantity !== undefined;
    if (isCount && isDelta) {
      throw new BadRequestException({
        code: 'STOCK_ADJUST_BOTH_GIVEN',
        message: 'Send either quantity or countedQuantity, not both.',
      });
    }
    if (!isCount && !isDelta) {
      throw new BadRequestException({
        code: 'STOCK_ADJUST_QUANTITY_REQUIRED',
        message: 'Send quantity or countedQuantity.',
      });
    }
    if (isCount && dto.expectedQuantity === undefined) {
      throw new BadRequestException({
        code: 'STOCK_ADJUST_EXPECTED_QUANTITY_REQUIRED',
        message: 'expectedQuantity is required with countedQuantity.',
      });
    }
    return isCount;
  }

  private zeroAdjustment(): BadRequestException {
    return new BadRequestException({
      code: 'STOCK_ADJUST_ZERO_QUANTITY',
      message: 'Adjustment quantity must not be zero.',
    });
  }

  private findBinStock(
    tx: Prisma.TransactionClient,
    tenantId: string,
    itemId: string,
    locationId: string,
    authorizedSiteIds: readonly string[],
  ) {
    return tx.inventoryStock.findFirst({
      where: {
        tenant_id: tenantId,
        catalog_item_id: itemId,
        location_id: locationId,
        site_id: { in: [...authorizedSiteIds] },
      },
      select: {
        quantity_on_hand: true,
        quantity_reserved: true,
        location: { select: { name: true } },
      },
    });
  }

  /** The bin name, from the stock row when present, else from the (site-scoped) location. */
  private async resolveBinName(
    tx: Prisma.TransactionClient,
    tenantId: string,
    locationId: string,
    authorizedSiteIds: readonly string[],
    stock: { location: { name: string } } | null,
  ): Promise<string> {
    if (stock) return stock.location.name;
    const location = await tx.storageLocation.findFirst({
      where: {
        tenant_id: tenantId,
        id: locationId,
        site_id: { in: [...authorizedSiteIds] },
      },
      select: { name: true },
    });
    return location?.name ?? '';
  }

  private countConflict(
    locationName: string,
    onHand: Decimal,
  ): ConflictException {
    return new ConflictException({
      code: 'STOCK_ADJUST_COUNT_CONFLICT',
      message: 'Bin stock changed since the count dialog was opened.',
      locationName,
      available: onHand.toString(),
    });
  }

  /** Count mode: the delta is counted minus the bin stock, only if that stock is still what the user saw. */
  private async resolveCountedDelta(
    tx: Prisma.TransactionClient,
    tenantId: string,
    itemId: string,
    dto: AdjustInventoryStockDto,
    authorizedSiteIds: readonly string[],
  ): Promise<number> {
    const stock = await this.findBinStock(
      tx,
      tenantId,
      itemId,
      dto.locationId,
      authorizedSiteIds,
    );
    const onHand = new Decimal(stock?.quantity_on_hand ?? 0);
    if (!onHand.equals(new Decimal(dto.expectedQuantity as number))) {
      throw this.countConflict(
        await this.resolveBinName(
          tx,
          tenantId,
          dto.locationId,
          authorizedSiteIds,
          stock,
        ),
        onHand,
      );
    }
    const delta = new Decimal(dto.countedQuantity as number).sub(onHand);
    if (delta.isZero()) throw this.zeroAdjustment();
    return delta.toNumber();
  }

  /** The ledger increment is atomic: re-reading after it catches a booking that slipped in after the check. */
  private async assertCountedQuantityHolds(
    tx: Prisma.TransactionClient,
    tenantId: string,
    itemId: string,
    dto: AdjustInventoryStockDto,
    authorizedSiteIds: readonly string[],
  ): Promise<void> {
    const stock = await this.findBinStock(
      tx,
      tenantId,
      itemId,
      dto.locationId,
      authorizedSiteIds,
    );
    const onHand = new Decimal(stock?.quantity_on_hand ?? 0);
    if (!onHand.equals(new Decimal(dto.countedQuantity as number))) {
      throw this.countConflict(
        await this.resolveBinName(
          tx,
          tenantId,
          dto.locationId,
          authorizedSiteIds,
          stock,
        ),
        onHand,
      );
    }
  }

  /** A correction below zero or below the reserved quantity names the bin and says why (AUT-3123). */
  private async assertAdjustmentKeepsStockNonNegative(
    tx: Prisma.TransactionClient,
    tenantId: string,
    itemId: string,
    locationId: string,
    quantity: number,
    authorizedSiteIds: readonly string[],
  ): Promise<void> {
    if (quantity >= 0) return;
    const stock = await this.findBinStock(
      tx,
      tenantId,
      itemId,
      locationId,
      authorizedSiteIds,
    );
    const onHand = new Decimal(stock?.quantity_on_hand ?? 0);
    const result = onHand.add(quantity);
    if (result.gte(0)) {
      const reserved = new Decimal(stock?.quantity_reserved ?? 0);
      if (result.gte(reserved)) return;
      throw await this.belowReserved(tx, tenantId, itemId, locationId, {
        reserved,
        locationName: stock?.location.name ?? '',
      });
    }
    const locationName = await this.resolveBinName(
      tx,
      tenantId,
      locationId,
      authorizedSiteIds,
      stock,
    );
    throw new BadRequestException({
      code: 'STOCK_ADJUST_INSUFFICIENT_ON_HAND',
      message: 'Adjustment would take the bin below zero.',
      locationName,
      available: onHand.toString(),
    });
  }

  /** Names the open workshop orders that hold the reserved quantity, tenant-scoped, same transaction. */
  private async belowReserved(
    tx: Prisma.TransactionClient,
    tenantId: string,
    itemId: string,
    locationId: string,
    bin: { reserved: Decimal; locationName: string },
  ): Promise<BadRequestException> {
    const reservations = await tx.partsReservation.findMany({
      where: {
        tenant_id: tenantId,
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: locationId,
        workshop_task_line_item: {
          tenant_id: tenantId,
          catalog_item_id: itemId,
        },
      },
      select: {
        workshop_task_line_item: {
          select: {
            workshop_task: {
              select: {
                workshop_order: { select: { id: true, order_number: true } },
              },
            },
          },
        },
      },
    });
    const orders = new Map<string, string>();
    for (const row of reservations) {
      const order = row.workshop_task_line_item.workshop_task.workshop_order;
      orders.set(order.id, order.order_number);
    }
    const holds = await tx.stockTransferReservation.findMany({
      where: {
        tenant_id: tenantId,
        catalog_item_id: itemId,
        location_id: locationId,
        released_at: null,
      },
      select: { transfer: { select: { transfer_number: true } } },
    });
    // Transfer numbers come last: the web pairs the leading numbers with orderIds.
    const holders = [
      ...orders.values(),
      ...new Set(holds.map((row) => row.transfer.transfer_number)),
    ];
    return new BadRequestException({
      code: 'STOCK_ADJUST_BELOW_RESERVED',
      message: 'Adjustment would take the bin below its reserved quantity.',
      locationName: bin.locationName,
      reserved: bin.reserved.toString(),
      orderNumbers: holders.join(', '),
      orderIds: [...orders.keys()].join(','),
    });
  }

  /** The caller's effective permissions (resolver, else legacy role). Shared with AUT-1050. */
  async resolveMemberAccess(tenantId: string): Promise<EffectiveAccess> {
    const authUser = this.tenantContext.getAuthenticatedUser();
    if (this.permissionResolver && authUser?.userId) {
      const resolved = await this.permissionResolver.resolve(authUser, {
        userId: authUser.userId,
        tenantId,
      });
      if (resolved) {
        return resolved;
      }
    }
    return legacyAccessOfRole(authUser?.role);
  }

  private async resolveInternalUserId(): Promise<string | null> {
    const firebaseUid = this.tenantContext.getAuthenticatedUser()?.userId;
    if (!firebaseUid) return null;
    const user = await this.prisma.user.findFirst({
      where: { firebaseUid },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  private async requireCatalogItem(tenantId: string, itemId: string) {
    const item = await this.prisma.catalogItem.findFirst({
      where: { id: itemId, tenant_id: tenantId },
    });
    if (!item) {
      throw new NotFoundException(`Catalog item ${itemId} not found`);
    }
    return item;
  }
}
