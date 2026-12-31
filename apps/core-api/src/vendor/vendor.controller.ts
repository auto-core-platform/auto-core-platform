import type { Prisma } from '@prisma/client';
import { parsePositiveListInt } from '../common/list-cursor/index.js';
import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Put,
  Query,
  Headers,
  UseGuards,
  UseInterceptors,
  HttpCode,
} from '@nestjs/common';
import { VendorBankMaskInterceptor } from './vendor-bank-mask.interceptor.js';
import { PurchasePriceInterceptor } from '../permissions/purchase-price-visibility.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiCreatedResponse,
  ApiExtraModels,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { VendorService } from './vendor.service.js';
import {
  QueryBuilder,
  type QueryParams,
} from '../common/utils/query-builder.js';
import { CreateVendorDto } from './dto/create-vendor.dto.js';
import { UpdateVendorDto } from './dto/update-vendor.dto.js';
import { CheckVendorDuplicatesDto } from './dto/check-vendor-duplicates.dto.js';
import {
  VendorHistoryEntryResponseDto,
  VendorCursorPageResponseDto,
  VendorDuplicateCandidateDto,
  VendorPaginatedResponseDto,
  VendorOpenOrdersResponseDto,
  VendorResponseDto,
} from './dto/vendor-response.dto.js';
import { VendorListService } from './vendor-list.service.js';
import { VendorPayablesService } from './vendor-payables.service.js';
import {
  VendorInvoicePageDto,
  VendorPayablesDto,
  VendorPayablesRowDto,
} from './dto/vendor-payables.dto.js';
import {
  parseIncludeInactive,
  inactiveVendorsOnly,
  parseVendorSortDirection,
  vendorOffsetBrandWhere,
} from './vendor-list-cursor.js';
import { VendorArticleQueryDto } from './dto/vendor-article.dto.js';
import { VendorArticleResponseDto } from './dto/vendor-article-response.dto.js';
import {
  ApiListCursorModeQuery,
  ApiListOffsetPaginationQueries,
} from '../common/dto/list-cursor-query.decorator.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';

function positiveInt(value?: string): number | undefined {
  const parsed = value ? parseInt(value, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/** Offset list parameters: only what the client sent; an empty result keeps the unpaged legacy answer. */
function buildVendorOffsetParams(query: {
  search?: string;
  page?: string;
  pageSize?: string;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
}): QueryParams {
  const queryParams: QueryParams = {};
  const page = parsePositiveListInt(query.page, 'page');
  const pageSize = parsePositiveListInt(query.pageSize, 'pageSize');
  if (query.search) queryParams.search = query.search;
  if (page) queryParams.page = page;
  if (pageSize) queryParams.pageSize = pageSize;
  if (query.sortField) {
    queryParams.sorting = [
      { field: query.sortField, direction: query.sortDirection ?? 'asc' },
    ];
  }
  return queryParams;
}

@UseInterceptors(VendorBankMaskInterceptor)
@Controller('vendors')
@UseGuards(PermissionGuard)
export class VendorController {
  constructor(
    private readonly vendorService: VendorService,
    private readonly vendorList: VendorListService,
    private readonly vendorPayables: VendorPayablesService,
  ) {}

  @Post()
  @ApiCreatedResponse({ type: VendorResponseDto })
  async create(@Body() createVendorDto: CreateVendorDto) {
    return this.vendorService.create(createVendorDto);
  }

  @Get('capped-count')
  @ApiOperation({
    operationId: 'VendorController_cappedCount',
    summary: 'Bounded match count for the supplier list (ADR-0035)',
  })
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiQuery({
    name: 'includeInactive',
    required: false,
    schema: { type: 'boolean' },
  })
  @ApiQuery({
    name: 'brandIds',
    required: false,
    description: 'Comma-separated brand ids; suppliers carrying any of them.',
    schema: { type: 'string' },
  })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  cappedCount(
    @Query('search') search?: string,
    @Query('brandIds') brandIds?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('includeInactive') includeInactive?: string,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.vendorList.cappedListCount(
      {
        search: search || undefined,
        includeInactive: parseIncludeInactive(includeInactive),
        brandIds: brandIds || undefined,
        page,
        pageSize,
      },
      scopeContext,
    );
  }

  @Get()
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiQuery({
    name: 'includeInactive',
    required: false,
    description:
      'true also lists deactivated suppliers (default: active only).',
    schema: { type: 'boolean' },
  })
  @ApiQuery({
    name: 'brandIds',
    required: false,
    description: 'Comma-separated brand ids; suppliers carrying any of them.',
    schema: { type: 'string' },
  })
  @ApiQuery({
    name: 'requiredBrandIds',
    required: false,
    description:
      'Offset mode only. Comma-separated brand ids; suppliers carrying all of them.',
    schema: { type: 'string' },
  })
  @ApiQuery({
    name: 'onlyInactive',
    required: false,
    description:
      'Offset mode only. Deactivated suppliers among the includeInactive=true matches.',
    schema: { type: 'boolean' },
  })
  @ApiListOffsetPaginationQueries()
  @ApiListCursorModeQuery()
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Cursor mode only. Default 50, maximum 100.',
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  @ApiExtraModels(VendorPaginatedResponseDto, VendorCursorPageResponseDto)
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(VendorPaginatedResponseDto) },
        { $ref: getSchemaPath(VendorCursorPageResponseDto) },
      ],
    },
  })
  async findAll(
    @Query('search') search?: string,
    @Query('brandIds') brandIds?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('sortField') sortField?: string,
    @Query('sortDirection') sortDirection?: 'asc' | 'desc',
    @Query('pagination') pagination?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('includeInactive') includeInactive?: string,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
    @Query('requiredBrandIds') requiredBrandIds?: string,
    @Query('onlyInactive') onlyInactive?: string,
  ) {
    const withInactive = parseIncludeInactive(includeInactive);
    if (pagination === 'cursor' || cursor) {
      return this.vendorList.findAllWithCursor(
        {
          search: search || undefined,
          includeInactive: withInactive,
          brandIds: brandIds || undefined,
          page,
          pageSize,
          sortField,
          sortDirection: parseVendorSortDirection(sortDirection),
          limit,
          cursor,
        },
        scopeContext,
      );
    }
    return this.findAllOffset(
      buildVendorOffsetParams({
        search,
        page,
        pageSize,
        sortField,
        sortDirection,
      }),
      vendorOffsetBrandWhere(brandIds, requiredBrandIds),
      withInactive,
      parseIncludeInactive(onlyInactive),
    );
  }

  private async findAllOffset(
    queryParams: QueryParams,
    brandWhere: Prisma.VendorWhereInput | undefined,
    withInactive: boolean,
    onlyInactive: boolean,
  ) {
    // The inactive matches are searched like `includeInactive`, so the count equals what that switch adds.
    const includeInactive = withInactive || onlyInactive;
    if (Object.keys(queryParams).length === 0 && !brandWhere && !onlyInactive) {
      const result = await this.vendorService.findAll(
        undefined,
        includeInactive,
      );
      return {
        data: result.data,
        meta: {
          total: result.total,
          page: 1,
          pageSize: result.data.length || 1,
          pageCount: 1,
        },
      };
    }
    // Search is the supplier search (AUT-3706), so the query builder gets no search fields.
    const prismaQuery = QueryBuilder.buildPrismaQuery(
      queryParams,
      ['name', 'email', 'account_number', 'createdAt'],
      [],
    );
    const restricted = await this.vendorList.restrictOffsetQuery(prismaQuery, {
      search: queryParams.search,
      brandWhere,
      includeInactive,
    });
    const result = await this.vendorService.findAll(
      onlyInactive ? inactiveVendorsOnly(restricted.args) : restricted.args,
      includeInactive,
    );
    return {
      data: result.data.map(restricted.match),
      meta: {
        total: result.total,
        page: queryParams.page ?? 1,
        pageSize: prismaQuery.take,
        pageCount: Math.ceil(result.total / prismaQuery.take),
      },
    };
  }

  @Get('payables')
  @ApiOperation({
    operationId: 'VendorController_payablesByVendor',
    summary: 'Open and overdue amount per supplier (AUT-1841)',
  })
  @ApiOkResponse({ type: [VendorPayablesRowDto] })
  payablesByVendor() {
    return this.vendorPayables.byVendor();
  }

  @Post('duplicates')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'VendorController_findDuplicates',
    summary:
      'Vendors of the tenant with a similar name or the same email, VAT ID or IBAN',
  })
  @ApiOkResponse({ type: [VendorDuplicateCandidateDto] })
  findDuplicates(@Body() probe: CheckVendorDuplicatesDto) {
    return this.vendorService.findDuplicateCandidates(probe);
  }

  @Get(':id')
  @ApiOkResponse({ type: VendorResponseDto })
  async findOne(@Param('id', ResourceIdPipe) id: string) {
    return this.vendorService.findOne(id);
  }

  @Put(':id')
  @ApiOkResponse({ type: VendorResponseDto })
  async update(
    @Param('id', ResourceIdPipe) id: string,
    @Body() updateVendorDto: UpdateVendorDto,
  ) {
    return this.vendorService.update(id, updateVendorDto);
  }

  @Get(':id/payables')
  @ApiOperation({
    operationId: 'VendorController_getPayables',
    summary: 'Open and overdue amount of one supplier (AUT-1841)',
  })
  @ApiOkResponse({ type: VendorPayablesDto })
  getPayables(@Param('id', ResourceIdPipe) id: string) {
    return this.vendorPayables.forVendor(id);
  }

  @Get(':id/invoices')
  @ApiOperation({
    operationId: 'VendorController_getInvoices',
    summary: 'Paged bill history of one supplier (AUT-1841)',
  })
  @ApiQuery({ name: 'page', required: false, schema: { type: 'integer' } })
  @ApiQuery({ name: 'pageSize', required: false, schema: { type: 'integer' } })
  @ApiQuery({ name: 'openOnly', required: false, schema: { type: 'boolean' } })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Contains match on bill number and internal number',
    schema: { type: 'string' },
  })
  @ApiQuery({
    name: 'from',
    required: false,
    description: 'First bill date (YYYY-MM-DD)',
    schema: { type: 'string' },
  })
  @ApiQuery({
    name: 'to',
    required: false,
    description: 'Last bill date (YYYY-MM-DD)',
    schema: { type: 'string' },
  })
  @ApiOkResponse({ type: VendorInvoicePageDto })
  getInvoices(
    @Param('id', ResourceIdPipe) id: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('openOnly') openOnly?: string,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.vendorPayables.listInvoices(id, {
      page: positiveInt(page),
      pageSize: positiveInt(pageSize),
      openOnly: openOnly === 'true',
      search,
      from,
      to,
    });
  }

  @Get(':id/articles')
  @UseInterceptors(PurchasePriceInterceptor)
  @ApiOkResponse({ type: [VendorArticleResponseDto] })
  async getArticles(
    @Param('id', ResourceIdPipe) id: string,
    @Query() query: VendorArticleQueryDto,
  ) {
    return this.vendorService.getArticles(id, query.catalogItemId);
  }

  @Get(':id/open-orders')
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiQuery({ name: 'siteId', required: false, type: String })
  @ApiQuery({ name: 'status', required: false, enum: ['open', 'all'] })
  @ApiOkResponse({ type: VendorOpenOrdersResponseDto })
  async getOpenOrders(
    @Param('id', ResourceIdPipe) id: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('siteId') siteId?: string,
    @Query('status') status?: string,
  ) {
    return this.vendorService.getOpenOrders(id, {
      page: positiveInt(page),
      limit: positiveInt(limit),
      siteId: siteId || undefined,
      status: status === 'all' ? 'all' : 'open',
    });
  }

  @Get(':id/bank-history')
  @ApiOperation({
    summary: 'Creation and master data changes of one supplier (AUT-3726)',
    operationId: 'VendorController_getBankHistory',
  })
  @ApiOkResponse({ type: [VendorHistoryEntryResponseDto] })
  async getBankHistory(@Param('id', ResourceIdPipe) id: string) {
    return this.vendorService.getHistory(id);
  }

  @Delete(':id')
  @ApiResponse({ status: 204, description: 'Vendor deleted successfully.' })
  @ApiResponse({
    status: 400,
    description: 'Vendor cannot be deleted because linked records exist.',
  })
  @ApiResponse({ status: 404, description: 'Vendor not found.' })
  async remove(@Param('id', ResourceIdPipe) id: string) {
    return this.vendorService.remove(id);
  }
}
