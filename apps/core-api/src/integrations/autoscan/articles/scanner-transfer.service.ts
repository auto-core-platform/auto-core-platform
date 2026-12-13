import { normalizeLocationCode } from '../../../inventory/location-mutation.helpers.js';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { CatalogItemDefaultLocationService } from '../../../inventory/catalog-item-default-location.service.js';
import { StockMoveService } from '../../../inventory/stock-move.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  refuse,
  type ScannerOperationContext,
} from '../scanner-request-resolver.service.js';
import type { ScannerPrincipal } from '../scanner-principal.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { ScannerWriteService } from '../scanner-write.service.js';
import { collectScopeIds } from './storage-scope.js';

/** Parts modules accept stock-enabled location types only (ADR-0044 section 4). */
const STOCK_TYPES = ['bin', 'staging_tote'] as const;

export type TransferRequest = {
  articleNumber: string | undefined;
  fromStorageCode: string | undefined;
  toStorageCode: string | undefined;
  /** Another autoscan storage location (warehouse) of the same installation. */
  toStorageLocation: string | undefined;
  quantity: string | undefined;
  setAsDefault: boolean;
};

export type AssignmentRequest = {
  articleNumber: string | undefined;
  storageCode: string | undefined;
};

type BinLookup = { id: string };

/**
 * Write side of the scanner's bin operations (ADR-0044 section 6): `TransferArticle` and the default-bin
 * operations. It maps contract codes to ids and calls `StockMoveService.moveWithinSite` and the default-bin
 * service; it never creates a `StockTransfer`. Runs inside the explicit-site context of `ScannerSiteRunner`.
 */
@Injectable()
export class ScannerTransferService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly stockMoves: StockMoveService,
    private readonly defaultLocations: CatalogItemDefaultLocationService,
    private readonly scannerWrites: ScannerWriteService,
  ) {}

  /** Moves stock bin to bin, or into another warehouse of the same site. Returns the moved article's id. */
  async transfer(
    principal: ScannerPrincipal,
    context: ScannerOperationContext,
    target: ScannerSiteTarget,
    input: TransferRequest,
  ): Promise<string> {
    const quantity = parseQuantity(input.quantity);
    const itemId = await this.itemId(input.articleNumber);
    const targetScope = await this.targetScope(
      principal,
      context,
      target,
      input.toStorageLocation,
    );
    const from = await this.requestBin(target, input.fromStorageCode);
    const to = await this.bin(target.siteId, input.toStorageCode, targetScope);
    const userId = context.tenantUserId;
    if (!userId) {
      throw refuse(principal, 'SCANNER_USER_NOT_LINKED');
    }
    // No scanner hint: a transfer response has no line or container to carry it (ADR-0044 section 7).
    await this.scannerWrites.record(
      {
        installationRowId: context.installationRowId,
        userId,
        operation: 'TransferArticle',
        catalogItemId: itemId,
        quantity,
        sourceLocationId: from.id,
        targetLocationId: to.id,
      },
      (tx) =>
        this.stockMoves.moveWithinSite(
          {
            itemId,
            fromLocationId: from.id,
            toLocationId: to.id,
            quantity,
            setAsDefault: input.setAsDefault,
            requireWholeUnits: true,
          },
          tx,
        ),
    );
    return itemId;
  }

  /** `UpdateStorageForArticle`: the bin becomes the default of its warehouse. */
  async setDefault(
    target: ScannerSiteTarget,
    input: AssignmentRequest,
  ): Promise<string> {
    const itemId = await this.itemId(input.articleNumber);
    const bin = await this.requestBin(target, input.storageCode);
    const tenantId = await this.tenantContext.getTenantId();
    await this.defaultLocations.setForLocation(
      { tenantId, siteId: target.siteId, itemId },
      bin.id,
    );
    return itemId;
  }

  /**
   * `RemoveStorageAssignmentFromArticle` and `RemoveArticleFromStorage`: clears the bin's default assignment.
   * Refused while the bin holds stock of the item, so an assignment never disappears together with stock.
   */
  async clearAssignment(
    target: ScannerSiteTarget,
    input: AssignmentRequest,
  ): Promise<string> {
    const itemId = await this.itemId(input.articleNumber);
    const bin = await this.requestBin(target, input.storageCode);
    const tenantId = await this.tenantContext.getTenantId();
    const held = await this.prisma.inventoryStock.findFirst({
      where: {
        site_id: target.siteId,
        catalog_item_id: itemId,
        location_id: bin.id,
        quantity_on_hand: { gt: 0 },
      },
      select: { id: true },
    });
    if (held) {
      throw new ConflictError('The bin still holds stock of this article.');
    }
    const rootId = await this.defaultLocations.resolveWarehouseRootId(
      this.prisma,
      tenantId,
      target.siteId,
      bin.id,
    );
    const assigned = await this.prisma.catalogItemDefaultLocation.findFirst({
      where: {
        site_id: target.siteId,
        catalog_item_id: itemId,
        warehouse_root_id: rootId,
        location_id: bin.id,
      },
      select: { id: true },
    });
    if (assigned) {
      await this.defaultLocations.clear(
        { tenantId, siteId: target.siteId, itemId },
        rootId,
      );
    }
    return itemId;
  }

  /**
   * Scope of the target bin: the request's warehouse, or the warehouse `ToStorageLocation` maps to. Another site
   * is refused before anything moves.
   */
  private async targetScope(
    principal: ScannerPrincipal,
    context: ScannerOperationContext,
    target: ScannerSiteTarget,
    toStorageLocation: string | undefined,
  ): Promise<Set<string>> {
    const code = toStorageLocation?.trim();
    if (!code) {
      return this.scopeOf(target.siteId, target.warehouseLocationId);
    }
    const mapping = await this.prisma.scannerStorageMapping.findFirst({
      where: {
        scanner_installation_id: context.installationRowId,
        storage_code: code,
      },
      select: { site_id: true, warehouse_location_id: true },
    });
    if (!mapping) {
      throw refuse(principal, 'SCANNER_STORAGE_UNKNOWN');
    }
    if (mapping.site_id !== target.siteId) {
      await this.refuseOtherSite(principal, target.siteId, mapping.site_id);
    }
    return this.scopeOf(target.siteId, mapping.warehouse_location_id);
  }

  /** Another GmbH is a plain type-2 refusal; another site of the same GmbH is `A20103`. */
  private async refuseOtherSite(
    principal: ScannerPrincipal,
    siteId: string,
    otherSiteId: string,
  ): Promise<never> {
    const sites = await this.prisma.site.findMany({
      where: { id: { in: [siteId, otherSiteId] } },
      select: { legal_entity_id: true },
    });
    if (new Set(sites.map((s) => s.legal_entity_id)).size > 1) {
      throw new ConflictError('Moves across legal entities are not possible.');
    }
    throw refuse(principal, 'SCANNER_SITE_CHANGE_REFUSED');
  }

  private async scopeOf(
    siteId: string,
    warehouseLocationId: string | null,
  ): Promise<Set<string>> {
    const locations = await this.prisma.storageLocation.findMany({
      where: { site_id: siteId, deletedAt: null },
      select: { id: true, parent_id: true },
    });
    return collectScopeIds(locations, warehouseLocationId);
  }

  /** A bin inside the request's own warehouse. */
  private async requestBin(
    target: ScannerSiteTarget,
    code: string | undefined,
  ): Promise<BinLookup> {
    return this.bin(
      target.siteId,
      code,
      await this.scopeOf(target.siteId, target.warehouseLocationId),
    );
  }

  private async bin(
    siteId: string,
    code: string | undefined,
    scope: Set<string>,
  ): Promise<BinLookup> {
    const trimmed = code?.trim();
    if (!trimmed) {
      throw new BadRequestError('Storage code is required');
    }
    const location = await this.prisma.storageLocation.findFirst({
      where: {
        site_id: siteId,
        code: normalizeLocationCode(trimmed),
        deletedAt: null,
        type: { in: [...STOCK_TYPES] },
      },
      select: { id: true },
    });
    if (!location || !scope.has(location.id)) {
      throw new NotFoundError('Storage not found');
    }
    return location;
  }

  private async itemId(articleNumber: string | undefined): Promise<string> {
    const sku = articleNumber?.trim();
    if (!sku) {
      throw new BadRequestError('Article number is required');
    }
    const item = await this.prisma.catalogItem.findFirst({
      where: { sku },
      select: { id: true },
    });
    if (!item) {
      throw new NotFoundError('Article not found');
    }
    return item.id;
  }
}

function parseQuantity(value: string | undefined): Prisma.Decimal {
  const text = value?.trim();
  if (!text || !/^\d+(\.\d+)?$/.test(text)) {
    throw new BadRequestError('Quantity is required');
  }
  const quantity = new Prisma.Decimal(text);
  if (quantity.lte(0)) {
    throw new BadRequestError('Quantity must be greater than zero');
  }
  return quantity;
}
