import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Body,
  Patch,
  Param,
  Query,
  Delete,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { parsePageModeParams } from '../../common/list-cursor/index.js';
import {
  ApiCreatedResponse,
  ApiExtraModels,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  getSchemaPath,
} from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  CustomerCreateIdempotencyService,
  IDEMPOTENCY_KEY_HEADER,
} from '../../customer/customer-create-idempotency.service.js';
import { SalesOrderService } from './sales-order.service.js';
import { SalesOrderPartsService } from './sales-order-parts.service.js';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { ApiPaginatedResponse } from '../../common/dto/paginated-response.dto.js';
import { InventoryItemResponseDto } from '../../inventory/dto/inventory-response.dto.js';
import { salesOrderBarcode } from './sales-order-barcode.js';
import { SalesOrderListService } from './sales-order-list.service.js';
import { salesOrderOffsetStatusFilter } from './sales-order-list-cursor.js';
import { CancelSalesOrderDto } from './dto/cancel-sales-order.dto.js';
import { CreateSalesOrderDto } from './dto/create-sales-order.dto.js';
import { PickSalesOrderDto } from './dto/pick-sales-order.dto.js';
import { ReleaseSalesOrderPicksDto } from './dto/release-sales-order-picks.dto.js';
import { UpdateSalesOrderDto } from './dto/update-sales-order.dto.js';
import { CreateSalesOrderInvoiceDto } from './dto/create-sales-order-invoice.dto.js';
import {
  SalesOrderCursorPageResponseDto,
  SalesOrderPaginatedResponseDto,
  ReleaseSalesOrderPicksResponseDto,
  SalesOrderResponseDto,
} from './dto/sales-order-response.dto.js';
import { WalkInSaleResponseDto } from './dto/walk-in-sale-response.dto.js';
import { InvoiceResponseDto } from '../dto/invoice-response.dto.js';
import {
  QueryBuilder,
  type QueryParams,
} from '../../common/utils/query-builder.js';
import {
  ApiListCursorModeQuery,
  ApiListOffsetPaginationQueries,
} from '../../common/dto/list-cursor-query.decorator.js';
import { CappedListCountResponseDto } from '../../common/dto/list-cursor-response.dto.js';
import { SCOPE_CONTEXT_HEADER } from '../../auth/scope-context/scope-context.constants.js';
import { PurchasePriceInterceptor } from '../../permissions/purchase-price-visibility.js';

export const SALES_ORDER_CREATE_IDEMPOTENCY_SCOPE = 'sales-orders.create';

@Controller('sales-orders')
@UseGuards(PermissionGuard)
@UseInterceptors(PurchasePriceInterceptor)
export class SalesOrderController {
  constructor(
    private readonly salesOrderService: SalesOrderService,
    private readonly salesOrderList: SalesOrderListService,
    private readonly createIdempotency: CustomerCreateIdempotencyService,
    private readonly orderParts: SalesOrderPartsService,
  ) {}

  @Post()
  @ApiCreatedResponse({ type: SalesOrderResponseDto })
  @ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: false,
    description:
      'Optional. The same key (per tenant) with the same body returns the first order and creates no second one.',
  })
  create(
    @Body() createDto: CreateSalesOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.createIdempotency.run(
      idempotencyKey,
      createDto,
      () => this.salesOrderService.create(createDto),
      (order) => order.id,
      (id) => this.salesOrderService.findOne(id),
      SALES_ORDER_CREATE_IDEMPOTENCY_SCOPE,
    );
  }

  @Post('walk-in-customer')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'The walk-in customer and the gross limit for a sale without customer data',
  })
  @ApiOkResponse({ type: WalkInSaleResponseDto })
  walkInSale() {
    return this.salesOrderService.walkInSale();
  }

  @Get('capped-count')
  @ApiOperation({
    summary: 'Bounded match count for the sales order list (ADR-0035)',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    description:
      'One or more of QUOTE, QUOTE_EXPIRED, QUOTE_REJECTED, DRAFT, CONFIRMED, IN_PROGRESS, COMPLETED, DELIVERED, INVOICED, CANCELLED, comma separated.',
    schema: { type: 'string' },
  })
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'params', required: false, schema: { type: 'string' } })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  cappedCount(
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('params') params?: string,
    @Query() rawQuery: Record<string, string | undefined> = {},
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.salesOrderList.cappedListCount(
      {
        status,
        search,
        params,
        page: rawQuery.page,
        pageSize: rawQuery.pageSize,
      },
      scopeContext,
    );
  }

  @Get()
  @ApiQuery({
    name: 'status',
    required: false,
    description:
      'One or more of QUOTE, QUOTE_EXPIRED, QUOTE_REJECTED, DRAFT, CONFIRMED, IN_PROGRESS, COMPLETED, DELIVERED, INVOICED, CANCELLED, comma separated.',
    schema: { type: 'string' },
  })
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiListOffsetPaginationQueries()
  @ApiListCursorModeQuery()
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Cursor mode only. Default 25, maximum 100.',
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiQuery({ name: 'params', required: false, schema: { type: 'string' } })
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  @ApiExtraModels(
    SalesOrderPaginatedResponseDto,
    SalesOrderCursorPageResponseDto,
  )
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(SalesOrderPaginatedResponseDto) },
        { $ref: getSchemaPath(SalesOrderCursorPageResponseDto) },
      ],
    },
  })
  async findAll(
    @Query('status') status?: string,
    @Query('params') rawParams?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('search') search?: string,
    @Query('sortField') sortField?: string,
    @Query('sortDirection') sortDirection?: 'asc' | 'desc',
    @Query('pagination') pagination?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    if (pagination === 'cursor' || Boolean(cursor)) {
      return this.salesOrderList.findAllWithCursor(
        {
          status,
          params: rawParams,
          page,
          pageSize,
          search,
          sortField,
          sortDirection,
          limit,
          cursor,
        },
        scopeContext,
      );
    }
    return this.findAllOffset({
      status,
      rawParams,
      page,
      pageSize,
      search,
      sortField,
      sortDirection,
    });
  }

  private async findAllOffset(query: {
    status?: string;
    rawParams?: string;
    page?: string;
    pageSize?: string;
    search?: string;
    sortField?: string;
    sortDirection?: 'asc' | 'desc';
  }) {
    const queryParams = this.parseQueryParams(query.rawParams);
    const pageParams = parsePageModeParams(query.page, query.pageSize);
    if (pageParams.page !== undefined) queryParams.page = pageParams.page;
    if (pageParams.pageSize !== undefined) {
      queryParams.pageSize = pageParams.pageSize;
    }
    if (query.search) queryParams.search = query.search;
    if (query.sortField) {
      queryParams.sorting = [
        {
          field: query.sortField,
          direction: query.sortDirection ?? 'asc',
        },
      ];
    }

    const withStatus = salesOrderOffsetStatusFilter(queryParams, query.status);

    const whitelist = [
      'status',
      'order_number',
      'total_amount',
      'createdAt',
      'customer.last_name',
      'customer.company_name',
    ];
    const prismaQuery = QueryBuilder.buildPrismaQuery(queryParams, whitelist);
    prismaQuery.where = withStatus(prismaQuery.where);
    const result = await this.salesOrderService.findAll(
      prismaQuery,
      queryParams.search,
    );

    return {
      data: result.data,
      meta: {
        total: result.total,
        page: queryParams.page ?? 1,
        pageSize: prismaQuery.take,
        pageCount: Math.ceil(result.total / prismaQuery.take),
      },
    };
  }

  private parseQueryParams(rawParams?: string): QueryParams {
    if (!rawParams) {
      return {};
    }

    try {
      const parsed = JSON.parse(rawParams) as QueryParams;

      return {
        filters: Array.isArray(parsed.filters) ? parsed.filters : undefined,
        sorting: Array.isArray(parsed.sorting) ? parsed.sorting : undefined,
        page:
          typeof parsed.page === 'number' && Number.isFinite(parsed.page)
            ? parsed.page
            : undefined,
        pageSize:
          typeof parsed.pageSize === 'number' &&
          Number.isFinite(parsed.pageSize)
            ? parsed.pageSize
            : undefined,
        search: typeof parsed.search === 'string' ? parsed.search : undefined,
      };
    } catch {
      throw new BadRequestException('params must be valid JSON');
    }
  }

  @Get(':id')
  @ApiOkResponse({ type: SalesOrderResponseDto })
  async findOne(@Param('id') id: string) {
    const order = await this.salesOrderService.findDetail(id);
    return { ...order, ...salesOrderBarcode(order.order_number) };
  }

  @Get(':id/parts')
  @ApiOperation({
    summary: "Part search with stock and bins of the order's site (AUT-3362)",
  })
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiPaginatedResponse(InventoryItemResponseDto)
  searchParts(
    @Param('id', ResourceIdPipe) id: string,
    @Query('search') search?: string,
  ) {
    return this.orderParts.search(id, search);
  }

  @Patch(':id')
  @ApiOkResponse({ type: SalesOrderResponseDto })
  update(@Param('id') id: string, @Body() updateDto: UpdateSalesOrderDto) {
    return this.salesOrderService.update(id, updateDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.salesOrderService.remove(id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cancel an order without an invoice; picked parts return to stock',
  })
  @ApiOkResponse({ type: SalesOrderResponseDto })
  cancel(@Param('id') id: string, @Body() dto: CancelSalesOrderDto) {
    return this.salesOrderService.cancel(
      id,
      dto.reason,
      dto.down_payment_resolution,
    );
  }

  @Post(':id/picks')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Bereitlegen (order or line) up to the ordered quantity',
  })
  @ApiNoContentResponse()
  async pick(
    @Param('id') id: string,
    @Body() dto: PickSalesOrderDto,
  ): Promise<void> {
    await this.salesOrderService.pickToOrdered(id, dto.item_id);
  }

  @Post(':id/release-picks')
  @ApiOperation({ summary: 'Kommissionierung zurücksetzen (order or line)' })
  @ApiCreatedResponse({ type: ReleaseSalesOrderPicksResponseDto })
  async releasePicks(
    @Param('id') id: string,
    @Body() dto: ReleaseSalesOrderPicksDto,
  ): Promise<ReleaseSalesOrderPicksResponseDto> {
    const result = await this.salesOrderService.releasePicks(id, dto.item_id);
    return { released_quantity: result.releasedQuantity };
  }

  @Post(':id/create-invoice')
  @ApiCreatedResponse({ type: InvoiceResponseDto })
  createInvoice(
    @Param('id') id: string,
    @Body() dto: CreateSalesOrderInvoiceDto,
  ) {
    return this.salesOrderService.createInvoiceFromOrder(
      id,
      dto.creditLimitReason,
    );
  }

  @Post(':id/create-partial-invoice')
  @ApiOperation({
    summary:
      'Draft an invoice for what is in stock; the rest moves to a follow-up order',
  })
  @ApiCreatedResponse({ type: InvoiceResponseDto })
  createPartialInvoice(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CreateSalesOrderInvoiceDto,
  ) {
    return this.salesOrderService.createPartialInvoiceFromOrder(
      id,
      dto.creditLimitReason,
    );
  }
}
