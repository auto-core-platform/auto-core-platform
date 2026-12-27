import { randomUUID } from 'node:crypto';
import { assertStockQuantityWithinLimit } from './stock-quantity-limit.js';
import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, TransactionType } from '@prisma/client';
import { SiteContextService } from '../site/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertStockQuantityValid } from './stock-quantity-unit.js';
import { locationInactive } from './location-hierarchy.helpers.js';
import { CatalogItemDefaultLocationService } from './catalog-item-default-location.service.js';
import {
  LedgerService,
  STOCK_ENABLED_LOCATION_TYPES,
} from './ledger.service.js';
import { assertNotPickingManaged } from './picking-managed-location.js';

import Decimal = Prisma.Decimal;

export interface MoveWithinSiteParams {
  itemId: string;
  fromLocationId: string;
  toLocationId: string;
  quantity: number | string | Decimal;
  /** Makes the target bin the default of its warehouse root for this item. */
  setAsDefault?: boolean;
}

export interface MoveWithinSiteResult {
  movementGroupId: string;
  itemId: string;
  fromLocationId: string;
  toLocationId: string;
  quantity: string;
}

type RawQuery = (
  query: TemplateStringsArray,
  ...values: unknown[]
) => Promise<unknown>;

/**
 * Locks the item's stock rows of the given bins in id order, the same order `pickParts` locks inventory stocks in,
 * so a move and a workshop pick on the same rows queue up instead of deadlocking.
 */
async function lockStockRowsSorted(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemId: string,
  locationIds: readonly string[],
): Promise<void> {
  const queryRaw = tx['$queryRaw'].bind(tx) as RawQuery;
  await queryRaw`
    SELECT id
    FROM inventory_stocks
    WHERE tenant_id = ${tenantId}
      AND catalog_item_id = ${itemId}
      AND location_id IN (${Prisma.join([...locationIds])})
    ORDER BY id
    FOR UPDATE
  `;
}

/** Bin-to-bin and warehouse-to-warehouse moves inside one site (ADR-0044 section 6). */
@Injectable()
export class StockMoveService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(LedgerService) private readonly ledger: LedgerService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(CatalogItemDefaultLocationService)
    private readonly defaultLocations: CatalogItemDefaultLocationService,
  ) {}

  /**
   * One posting group (`movement_group_id`) with TRANSFER_OUT and TRANSFER_IN at the current moving average.
   * Refuses more than `on_hand - reserved`, so reserved stock never moves. `tx` lets the scanner join its own transaction.
   */
  async moveWithinSite(
    params: MoveWithinSiteParams,
    tx?: Prisma.TransactionClient,
  ): Promise<MoveWithinSiteResult> {
    if (tx) return this.run(params, tx);
    return this.prisma.$transaction((inner) => this.run(params, inner));
  }

  private async run(
    params: MoveWithinSiteParams,
    tx: Prisma.TransactionClient,
  ): Promise<MoveWithinSiteResult> {
    const tenantId = await this.tenantContext.getTenantId();
    assertStockQuantityWithinLimit(Number(params.quantity));
    const quantity = new Decimal(params.quantity.toString());
    if (quantity.lte(0)) {
      throw new UnprocessableEntityException({
        code: 'STOCK_MOVE_INVALID',
        message: 'Move quantity must be greater than zero.',
      });
    }
    if (params.fromLocationId === params.toLocationId) {
      throw new UnprocessableEntityException({
        code: 'STOCK_MOVE_INVALID',
        message: 'Source and target bin must differ.',
      });
    }

    const siteId = await this.assertLocationsInOneSite(tx, tenantId, params);
    const item = await tx.catalogItem.findFirst({
      where: { id: params.itemId, tenant_id: tenantId },
      select: { id: true, unit: true },
    });
    if (!item) throw new NotFoundException('Inventory item not found');
    assertStockQuantityValid({ unit: item.unit, quantity });

    await lockStockRowsSorted(tx, tenantId, params.itemId, [
      params.fromLocationId,
      params.toLocationId,
    ]);
    const source = await tx.inventoryStock.findFirst({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: params.itemId,
        location_id: params.fromLocationId,
      },
      select: { quantity_on_hand: true, quantity_reserved: true },
    });
    const free = source
      ? new Decimal(source.quantity_on_hand).sub(source.quantity_reserved)
      : new Decimal(0);
    if (quantity.gt(free)) {
      throw new UnprocessableEntityException({
        code: 'STOCK_MOVE_INSUFFICIENT_AVAILABLE',
        message: 'Move quantity exceeds the free stock of the source bin.',
      });
    }

    const movementGroupId = randomUUID();
    const costBasis = await this.currentAverageCost(
      tx,
      tenantId,
      siteId,
      params.itemId,
    );
    await this.ledger.recordTransactions(
      [
        {
          itemId: params.itemId,
          locationId: params.fromLocationId,
          quantity: quantity.negated(),
          type: TransactionType.TRANSFER_OUT,
          referenceId: movementGroupId,
          movementGroupId,
          costBasis,
        },
        {
          itemId: params.itemId,
          locationId: params.toLocationId,
          quantity,
          type: TransactionType.TRANSFER_IN,
          referenceId: movementGroupId,
          movementGroupId,
          costBasis,
        },
      ],
      tx,
    );

    if (params.setAsDefault) {
      await this.defaultLocations.setForLocation(
        { tenantId, siteId, itemId: params.itemId },
        params.toLocationId,
        tx,
      );
    }

    return {
      movementGroupId,
      itemId: params.itemId,
      fromLocationId: params.fromLocationId,
      toLocationId: params.toLocationId,
      quantity: quantity.toString(),
    };
  }

  /** Both bins must exist, hold stock and lie in one site the caller may use. Returns that site. */
  private async assertLocationsInOneSite(
    tx: Prisma.TransactionClient,
    tenantId: string,
    params: MoveWithinSiteParams,
  ): Promise<string> {
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const locations = await tx.storageLocation.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: [params.fromLocationId, params.toLocationId] },
        site_id: { in: [...authorizedSiteIds] },
      },
      select: {
        id: true,
        site_id: true,
        type: true,
        is_active: true,
        deletedAt: true,
      },
    });
    const from = locations.find((l) => l.id === params.fromLocationId);
    const to = locations.find((l) => l.id === params.toLocationId);
    if (!from || !to || from.deletedAt) {
      throw new NotFoundException('Location not found');
    }
    assertNotPickingManaged(from.type, to.type);
    if (to.is_active === false || to.deletedAt) throw locationInactive();
    if (from.site_id !== to.site_id) {
      throw new UnprocessableEntityException({
        code: 'STOCK_MOVE_CROSS_SITE',
        message: 'Both bins must belong to the same site.',
      });
    }
    if (
      !STOCK_ENABLED_LOCATION_TYPES.has(from.type) ||
      !STOCK_ENABLED_LOCATION_TYPES.has(to.type)
    ) {
      throw new UnprocessableEntityException({
        code: 'STOCK_MOVE_INVALID',
        message: 'Stock can only move between stock-enabled locations.',
      });
    }
    return from.site_id;
  }

  /** Moving average of the site's legal entity; transfers carry it without changing it. */
  private async currentAverageCost(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    itemId: string,
  ): Promise<Decimal | null> {
    const site = await tx.site.findFirst({
      where: { tenant_id: tenantId, id: siteId },
      select: { legal_entity_id: true },
    });
    if (!site?.legal_entity_id) return null;
    const valuation = await tx.inventoryValuation.findFirst({
      where: {
        tenant_id: tenantId,
        legal_entity_id: site.legal_entity_id,
        catalog_item_id: itemId,
      },
      select: { average_unit_cost: true },
    });
    return valuation?.average_unit_cost ?? null;
  }
}
