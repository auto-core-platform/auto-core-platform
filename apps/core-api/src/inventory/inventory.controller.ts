import { isUUID } from 'class-validator';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  BadRequestException,
  UseInterceptors,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import type { Request } from 'express';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiHeader,
  ApiOkResponse,
  ApiQuery,
  ApiOperation,
  ApiResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { InventoryService } from './inventory.service.js';
import { LedgerService } from './ledger.service.js';
import { InventoryItemMutationsService } from './inventory-item-mutations.service.js';
import { CreateInventoryItemDto } from './dto/create-inventory-item.dto.js';
import {
  AdjustmentValuationResponseDto,
  AvailabilityCheckResultDto,
  CatalogItemResponseDto,
  InventoryItemDetailResponseDto,
  InventoryOtherSiteStockDto,
  InventorySiteItemStockDto,
  InventoryStockByLocationDto,
  InventoryItemResponseDto,
  InventoryTransactionPageResponseDto,
  InventoryTransactionResponseDto,
  SkuLookupResultDto,
} from './dto/inventory-response.dto.js';
import { ApiPaginatedResponse } from '../common/dto/paginated-response.dto.js';
import {
  ApiInventorySort,
  parsePositiveInt,
  parseSortDirection,
} from './inventory-list-query.js';
import { ReceiveInventoryStockDto } from './dto/receive-inventory-stock.dto.js';
import {
  MoveInventoryStockDto,
  MoveInventoryStockResponseDto,
} from './dto/move-inventory-stock.dto.js';
import { IDEMPOTENCY_KEY_HEADER } from '../customer/customer-create-idempotency.service.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { StockMoveService } from './stock-move.service.js';
import { InventoryCostSummaryService } from './inventory-cost-summary.service.js';
import { InventoryMovementSummaryService } from './inventory-movement-summary.service.js';
import { CatalogItemDefaultLocationService } from './catalog-item-default-location.service.js';
import { AdjustInventoryStockDto } from './dto/adjust-inventory-stock.dto.js';
import {
  GuardedInventoryPricePatchDto,
  GuardedPriceErrorDto,
  GuardedPriceReceiptDto,
} from './dto/guarded-inventory-price.dto.js';
import { UpdateInventoryItemDto } from './dto/update-inventory-item.dto.js';
import { MAX_SITE_STOCK_ITEMS } from './inventory-site-stock.js';
import { InventoryPatchBodyPipe } from './inventory-patch-body.pipe.js';
import { GuardedPriceService } from './guarded-price/guarded-price.service.js';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import {
  DEFAULT_HISTORY_LIMIT,
  MAX_HISTORY_LIMIT,
  resolveHistoryLimit,
} from './inventory-history-query.js';
import {
  assertNoPageModeLimit,
  parsePageModeParams,
  parsePositiveListInt,
} from '../common/list-cursor/index.js';
import { ApiListCursorModeQuery } from '../common/dto/list-cursor-query.decorator.js';
import { PurchasePriceInterceptor } from '../permissions/purchase-price-visibility.js';

@ApiExtraModels(
  GuardedInventoryPricePatchDto,
  GuardedPriceReceiptDto,
  GuardedPriceErrorDto,
  UpdateInventoryItemDto,
)
@Controller('inventory')
@UseGuards(PermissionGuard)
@UseInterceptors(PurchasePriceInterceptor)
export class InventoryController {
  constructor(
    private readonly inventoryService: InventoryService,
    private readonly ledgerService: LedgerService,
    private readonly inventoryItemMutations: InventoryItemMutationsService,
    private readonly guardedPrice: GuardedPriceService,
    private readonly inventoryPatchBodyPipe: InventoryPatchBodyPipe,
    private readonly stockMove: StockMoveService,
    private readonly defaultLocations: CatalogItemDefaultLocationService,
    private readonly costSummary: InventoryCostSummaryService,
    private readonly movementSummary: InventoryMovementSummaryService,
  ) {}

  @Get('availability/:sku')
  @ApiOkResponse({ type: AvailabilityCheckResultDto })
  async checkAvailability(@Param('sku') sku: string) {
    return await this.inventoryService.checkAvailability(sku);
  }

  @Get('sku-lookup/:sku')
  @ApiOperation({
    summary:
      'Find the item that already holds a part number (trimmed, case-insensitive) and items whose number differs only in separators',
  })
  @ApiOkResponse({ type: SkuLookupResultDto })
  async lookupSku(@Param('sku') sku: string): Promise<SkuLookupResultDto> {
    const existing = await this.inventoryService.findBySku(sku);
    return {
      exists: existing !== null,
      itemId: existing?.id ?? null,
      inactive: existing?.inactive ?? false,
      similar: await this.inventoryService.findSimilarBySku(sku),
    };
  }

  @Get('stock-at-site')
  @ApiOperation({
    summary: 'Available stock of up to 50 items at one site of the tenant',
  })
  @ApiQuery({
    name: 'siteId',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  })
  @ApiQuery({
    name: 'itemIds',
    required: true,
    description: 'Comma-separated catalog item ids (max 50)',
    schema: { type: 'string' },
  })
  @ApiOkResponse({ type: [InventorySiteItemStockDto] })
  async stockAtSite(
    @Query('siteId', ResourceIdPipe) siteId: string,
    @Query('itemIds') itemIds: string,
  ) {
    const ids = [
      ...new Set(
        (itemIds ?? '')
          .split(',')
          .map((id) => id.trim())
          .filter((id) => id.length > 0),
      ),
    ];
    if (ids.length > MAX_SITE_STOCK_ITEMS || !ids.every((id) => isUUID(id))) {
      throw new BadRequestException(
        `itemIds must be up to ${MAX_SITE_STOCK_ITEMS} comma-separated UUIDs`,
      );
    }
    return await this.inventoryService.findStockAtSite(siteId, ids);
  }

  @Get('capped-count')
  @ApiOperation({
    summary: 'Bounded match count for parts list filters (ADR-0035 pilot)',
  })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  @ApiQuery({
    name: 'belowMin',
    required: false,
    description: 'Only parts below their minimum stock at the active site.',
    schema: { type: 'boolean' },
  })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  async cappedCount(
    @Query('search') search?: string,
    @Query('location') location?: string,
    @Query('brand') brand?: string,
    @Query('brandId') brandId?: string,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
    @Query('includeInactive') includeInactive?: string,
    @Query('belowMin') belowMin?: string,
  ) {
    return await this.inventoryService.cappedListCount(
      {
        search,
        location,
        brand,
        brandId: parsePositiveInt(brandId),
        includeInactive: includeInactive === 'true' || undefined,
        ...(belowMin === 'true' ? { belowMin: true } : {}),
      },
      scopeContext,
    );
  }

  @Get(':id/history')
  @ApiQuery({
    name: 'movement',
    required: false,
    schema: { type: 'string', format: 'uuid' },
  })
  @ApiQuery({
    name: 'cursor',
    required: false,
    description: 'Opaque cursor from meta.nextCursor of the previous page',
    schema: { type: 'string' },
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: {
      type: 'integer',
      minimum: 1,
      maximum: MAX_HISTORY_LIMIT,
      default: DEFAULT_HISTORY_LIMIT,
    },
  })
  @ApiOkResponse({ type: InventoryTransactionPageResponseDto })
  async getHistory(
    @Param('id', ResourceIdPipe) id: string,
    @Query('movement') movement?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    const page = await this.ledgerService.getTransactionHistoryPage(id, {
      limit: resolveHistoryLimit(limit),
      cursor,
    });
    // A deep link (e.g. from the accounting export) must always show its movement.
    // A malformed id (hand-edited link) is ignored instead of failing the whole ledger.
    if (
      movement &&
      !cursor &&
      isUUID(movement) &&
      !page.data.some((tx) => tx.id === movement)
    ) {
      const linked = await this.ledgerService.findTransactionHistoryEntry(
        id,
        movement,
      );
      if (linked) page.data.push(linked);
    }
    return page;
  }

  @Get(':id/stock-by-location')
  @ApiOkResponse({ type: [InventoryStockByLocationDto] })
  async getStockByLocation(@Param('id', ResourceIdPipe) id: string) {
    return await this.inventoryService.findStockByLocation(id);
  }

  @Get(':id/stock-other-sites')
  @ApiOkResponse({ type: [InventoryOtherSiteStockDto] })
  async getStockAtOtherSites(@Param('id', ResourceIdPipe) id: string) {
    return await this.inventoryService.findStockAtOtherSites(id);
  }

  @Get(':id')
  @ApiOkResponse({ type: InventoryItemDetailResponseDto })
  async findOne(@Param('id', ResourceIdPipe) id: string) {
    const item = await this.inventoryService.findOne(id);
    const [costSummary, movementSummary] = await Promise.all([
      this.costSummary.findForCaller(id),
      this.movementSummary.findForActiveSite(id),
    ]);
    return {
      ...item,
      ...(costSummary ? { cost_summary: costSummary } : {}),
      ...(movementSummary ? { movement_summary: movementSummary } : {}),
    };
  }

  @Post(':id/receive')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: false,
    description:
      'Optional. The same key (per tenant) with the same body books once.',
  })
  async receiveStock(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ReceiveInventoryStockDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    await this.inventoryItemMutations.receiveStock(id, dto, idempotencyKey);
  }

  @Get(':id/adjustment-valuation')
  @ApiQuery({
    name: 'locationId',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  })
  @ApiOkResponse({ type: AdjustmentValuationResponseDto })
  async getAdjustmentValuation(
    @Param('id', ResourceIdPipe) id: string,
    @Query('locationId', ResourceIdPipe) locationId: string,
  ) {
    return await this.inventoryItemMutations.getAdjustmentValuation(
      id,
      locationId,
    );
  }

  @Post('transactions/:transactionId/reverse')
  @ApiCreatedResponse({ type: InventoryTransactionResponseDto })
  async reverseTransaction(
    @Param('transactionId', ResourceIdPipe) transactionId: string,
  ) {
    return await this.inventoryItemMutations.reverseTransaction(transactionId);
  }

  @Post(':id/adjust')
  @HttpCode(HttpStatus.NO_CONTENT)
  async adjustStock(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: AdjustInventoryStockDto,
  ) {
    await this.inventoryItemMutations.adjustStock(id, dto);
  }

  @Post(':id/move')
  @ApiCreatedResponse({ type: MoveInventoryStockResponseDto })
  async moveStock(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: MoveInventoryStockDto,
  ): Promise<MoveInventoryStockResponseDto> {
    return await this.stockMove.moveWithinSite({
      itemId: id,
      fromLocationId: dto.fromLocationId,
      toLocationId: dto.toLocationId,
      quantity: dto.quantity,
      setAsDefault: dto.setAsDefault,
    });
  }

  @Delete(':id/default-location')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiQuery({
    name: 'warehouseRootId',
    required: false,
    schema: { type: 'string', format: 'uuid' },
  })
  async clearDefaultLocation(
    @Param('id', ResourceIdPipe) id: string,
    @Query('warehouseRootId') warehouseRootId?: string,
  ) {
    await this.defaultLocations.clearForActiveSite(id, warehouseRootId ?? null);
  }

  @Patch(':id')
  @ApiBody({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(UpdateInventoryItemDto) },
        { $ref: getSchemaPath(GuardedInventoryPricePatchDto) },
      ],
    },
  })
  @ApiOkResponse({
    type: CatalogItemResponseDto,
    description:
      'Updated catalog item (legacy full body or guarded price receipt)',
  })
  @ApiResponse({ status: 400, type: GuardedPriceErrorDto })
  @ApiResponse({ status: 409, type: GuardedPriceErrorDto })
  @ApiResponse({ status: 410, type: GuardedPriceErrorDto })
  @ApiResponse({ status: 422, type: GuardedPriceErrorDto })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'UUIDv7; required for guarded PATCH (expectedRevision present)',
  })
  @ApiQuery({
    name: 'operationKey',
    required: false,
    description: 'Fallback for Idempotency-Key when a proxy strips the header',
  })
  async updateItem(
    @Param('id', ResourceIdPipe) id: string,
    @Req() req: Request,
    @Query('operationKey') operationKey?: string,
  ) {
    const body = await this.inventoryPatchBodyPipe.transform(req.body, {
      type: 'body',
      metatype: Object,
    });
    const idempotencyKey = readOptionalRequestHeader(req, 'idempotency-key');
    if (body.mode === 'guarded') {
      return await this.guardedPrice.patchGuardedPrice(
        id,
        body.retailPrice,
        body.expectedRevision,
        idempotencyKey,
        operationKey,
      );
    }
    return await this.inventoryItemMutations.updateItem(id, body.dto);
  }

  @Get()
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  @ApiListCursorModeQuery()
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'location', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'brand', required: false, schema: { type: 'string' } })
  @ApiQuery({
    name: 'brandId',
    required: false,
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiQuery({ name: 'vendorId', required: false, schema: { type: 'string' } })
  @ApiQuery({
    name: 'notVendorId',
    required: false,
    schema: { type: 'string' },
  })
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  @ApiQuery({
    name: 'belowMin',
    required: false,
    description: 'Only parts below their minimum stock at the active site.',
    schema: { type: 'boolean' },
  })
  @ApiQuery({
    name: 'withSuccessors',
    required: false,
    description:
      'Adds `successor_item` to superseded parts; offset pagination only.',
    schema: { type: 'boolean' },
  })
  @ApiInventorySort()
  @ApiPaginatedResponse(InventoryItemResponseDto)
  async findAll(
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('search') search?: string,
    @Query('location') location?: string,
    @Query('brand') brand?: string,
    @Query('brandId') brandId?: string,
    @Query('vendorId') vendorId?: string,
    @Query('notVendorId') notVendorId?: string,
    @Query('sortField') sortField?: string,
    @Query('sortDirection') sortDirection?: string,
    @Query('limit') limit?: string,
    @Query('pagination') pagination?: string,
    @Query('cursor') cursor?: string,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
    @Query('includeInactive') includeInactive?: string,
    @Query('belowMin') belowMin?: string,
    @Query('withSuccessors') withSuccessors?: string,
  ) {
    const useCursor = pagination === 'cursor' || Boolean(cursor);
    if (useCursor) {
      return await this.inventoryService.findAllWithCursor(
        {
          ...parsePageModeParams(page, pageSize),
          limit: parsePositiveListInt(limit, 'limit'),
          search,
          location,
          brand,
          brandId: parsePositiveInt(brandId),
          vendorId,
          notVendorId,
          includeInactive: includeInactive === 'true' || undefined,
          ...(belowMin === 'true' ? { belowMin: true } : {}),
          sortField,
          sortDirection: parseSortDirection(sortDirection),
          cursor,
        },
        scopeContext,
      );
    }
    assertNoPageModeLimit(limit);
    return await this.inventoryService.findAll({
      ...parsePageModeParams(page, pageSize),
      search,
      location,
      brand,
      brandId: parsePositiveInt(brandId),
      vendorId,
      notVendorId,
      includeInactive: includeInactive === 'true' || undefined,
      ...(belowMin === 'true' ? { belowMin: true } : {}),
      ...(withSuccessors === 'true' ? { withSuccessors: true } : {}),
      sortField,
      sortDirection: parseSortDirection(sortDirection),
    });
  }

  @Post()
  @ApiCreatedResponse({ type: CatalogItemResponseDto })
  async createItem(@Body() createInventoryItemDto: CreateInventoryItemDto) {
    const { initial_stock: initialStock, ...itemData } = createInventoryItemDto;
    if (initialStock) {
      return await this.inventoryItemMutations.createItemWithInitialStock({
        ...itemData,
        initial_stock: initialStock,
      });
    }
    return await this.inventoryService.createItem(itemData);
  }
}

function readOptionalRequestHeader(
  req: Request,
  headerName: string,
): string | undefined {
  const value = req.headers[headerName.toLowerCase()];
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}
