import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiExtraModels,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { VehicleStockStatus } from '@prisma/client';
import {
  PURCHASE_DRAFT_FILTER,
  VehicleStockQueryService,
} from './vehicle-stock-query.service.js';
import { PatchVehicleStockDto } from './dto/patch-vehicle-stock.dto.js';
import { VehicleMoveTargetsDto } from './dto/vehicle-move-targets.dto.js';
import { MoveVehicleSiteDto } from './dto/move-vehicle-site.dto.js';
import { CreateVehicleCostDto } from './dto/vehicle-cost.dto.js';
import { VehicleCostService } from './vehicle-cost.service.js';
import { VehicleStockMoveService } from './vehicle-stock-move.service.js';
import { VehicleStockReportsService } from './vehicle-stock-reports.service.js';
import { VehicleMarginVatCorrectionsService } from './vehicle-margin-vat-corrections.service.js';
import { VehicleMarginVatCorrectionsResponseDto } from './dto/vehicle-margin-vat-corrections.dto.js';
import {
  VehicleStockAgeReportQueryDto,
  VehicleStockMarginReportQueryDto,
  VehicleStockAgeReportResponseDto,
  VehicleStockMarginReportResponseDto,
  VehicleStockMarginRoleTotalsDto,
} from './dto/vehicle-stock-reports.dto.js';
import {
  GewaehrleistungDueCursorPageResponseDto,
  GewaehrleistungDueListQueryDto,
  GewaehrleistungDueListResponseDto,
} from './dto/gewaehrleistung-due-list.dto.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { GewaehrleistungDueContactService } from './gewaehrleistung/gewaehrleistung-due-contact.service.js';
import { GewaehrleistungDueListReadService } from './gewaehrleistung/gewaehrleistung-due-list.read.js';
import { GewaehrleistungDueCursorListService } from './gewaehrleistung/gewaehrleistung-due-cursor-list.service.js';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import {
  ApiListCursorModeQuery,
  ApiListOffsetPaginationQueries,
} from '../common/dto/list-cursor-query.decorator.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  omitVehicleCost,
  VehicleCostVisibility,
} from './vehicle-cost-visibility.js';
import { VehicleCostReport } from './vehicle-cost-response.interceptor.js';
import { RESERVATION_EXPIRED_FILTER } from './vehicle-reservation.js';
import { SALE_DRAFT_FILTER } from './vehicle-sale-open-drafts.js';
import { dispatchVehicleStockList } from './vehicle-stock-list.route.js';

/** Ordering or filtering by cost would leak the hidden values. */
function withoutCostQuery(
  query: VehicleStockAgeReportQueryDto,
): VehicleStockAgeReportQueryDto {
  return {
    ...query,
    missing_cost: undefined,
    sort: query.sort?.startsWith('cost_basis:') ? undefined : query.sort,
  };
}

@ApiTags('vehicle-stock')
@ApiExtraModels(
  VehicleStockMarginRoleTotalsDto,
  GewaehrleistungDueListResponseDto,
  GewaehrleistungDueCursorPageResponseDto,
)
@UseGuards(PermissionGuard)
@Controller('vehicle-stock')
export class VehicleStockController {
  constructor(
    private readonly stock: VehicleStockQueryService,
    private readonly moves: VehicleStockMoveService,
    private readonly costs: VehicleCostService,
    private readonly reports: VehicleStockReportsService,
    private readonly gewaehrleistungDueCursorList: GewaehrleistungDueCursorListService,
    private readonly gewaehrleistungDueList: GewaehrleistungDueListReadService,
    private readonly gewaehrleistungDueContact: GewaehrleistungDueContactService,
    private readonly tenantContext: TenantContextService,
    private readonly costVisibility: VehicleCostVisibility,
    private readonly vatCorrections: VehicleMarginVatCorrectionsService,
  ) {}

  @Get('capped-count')
  @ApiOperation({
    summary:
      'Bounded match count for dealer stock list filters (ADR-0035 pilot)',
  })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  @ApiQuery({ name: 'make', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'price_max', required: false, schema: { type: 'string' } })
  @ApiQuery({
    name: 'standing_days_over',
    required: false,
    schema: { type: 'string' },
  })
  cappedCount(
    @Query('search') search?: string,
    @Query('stock_status') stockStatus?: string,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
    @Query('make') make?: string,
    @Query('price_max') priceMax?: string,
    @Query('standing_days_over') standingDaysOver?: string,
  ) {
    return this.stock.cappedListCount(
      {
        search,
        stock_status: stockStatus,
        make,
        price_max: priceMax,
        standing_days_over: standingDaysOver,
      },
      scopeContext,
    );
  }

  @Get()
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiQuery({
    name: 'stock_status',
    required: false,
    schema: {
      type: 'string',
      enum: [
        ...Object.values(VehicleStockStatus),
        PURCHASE_DRAFT_FILTER,
        RESERVATION_EXPIRED_FILTER,
        SALE_DRAFT_FILTER,
      ],
    },
  })
  @ApiListOffsetPaginationQueries({ includeLimit: true })
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  @ApiListCursorModeQuery()
  @ApiQuery({ name: 'make', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'price_max', required: false, schema: { type: 'string' } })
  @ApiQuery({
    name: 'standing_days_over',
    required: false,
    schema: { type: 'string' },
  })
  list(
    @Query('search') search?: string,
    @Query('stock_status') stockStatus?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('pageSize') pageSize?: string,
    @Query('sortField') sortField?: string,
    @Query('sortDirection') sortDirection?: 'asc' | 'desc',
    @Query('pagination') pagination?: string,
    @Query('cursor') cursor?: string,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
    @Query('make') make?: string,
    @Query('price_max') priceMax?: string,
    @Query('standing_days_over') standingDaysOver?: string,
  ) {
    return this.costVisibility.project(
      dispatchVehicleStockList(
        this.stock,
        {
          search,
          stockStatus,
          page,
          limit,
          pageSize,
          sortField,
          sortDirection,
          pagination,
          cursor,
          make,
          price_max: priceMax,
          standing_days_over: standingDaysOver,
        },
        scopeContext,
      ),
    );
  }

  @Get('reports/stock-age')
  @ApiOperation({ summary: 'List dealer stock vehicles by days in stock' })
  @ApiOkResponse({
    type: VehicleStockAgeReportResponseDto,
    description: 'Paginated stock age report',
  })
  @VehicleCostReport()
  async stockAgeReport(@Query() query: VehicleStockAgeReportQueryDto) {
    const hideCost = !(await this.costVisibility.canReadReportCost());
    const report = await this.reports.stockAge(
      hideCost ? withoutCostQuery(query) : query,
    );
    return hideCost ? omitVehicleCost(report) : report;
  }

  @Get('reports/margin')
  @ApiOperation({ summary: 'List invoiced vehicle margins for a date period' })
  @ApiQuery({
    name: 'from',
    required: true,
    schema: { type: 'string', format: 'date' },
  })
  @ApiQuery({
    name: 'to',
    required: true,
    schema: { type: 'string', format: 'date' },
  })
  @ApiOkResponse({
    type: VehicleStockMarginReportResponseDto,
    description: 'Paginated vehicle margin report and totals',
  })
  @VehicleCostReport()
  marginReport(@Query() query: VehicleStockMarginReportQueryDto) {
    return this.reports.margin(query);
  }

  @Get('reports/margin-vat-corrections')
  @ApiOperation({
    summary: 'List invoiced vehicle sales whose stored margin VAT is wrong',
  })
  @ApiOkResponse({ type: VehicleMarginVatCorrectionsResponseDto })
  @VehicleCostReport()
  marginVatCorrections() {
    return this.vatCorrections.list();
  }

  @Get('gewaehrleistung-due/capped-count')
  @ApiOperation({
    operationId: 'VehicleStockController_gewaehrleistungDueCappedCount',
    summary: 'Bounded match count for the Gewährleistung-due list (ADR-0035)',
  })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  gewaehrleistungDueCappedCount(
    @Query() query: GewaehrleistungDueListQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.gewaehrleistungDueCursorList.cappedListCount(
      query,
      scopeContext,
    );
  }

  @Get('gewaehrleistung-due')
  @ApiOperation({
    summary: 'List consumer vehicle sales nearing base-period end',
  })
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(GewaehrleistungDueListResponseDto) },
        { $ref: getSchemaPath(GewaehrleistungDueCursorPageResponseDto) },
      ],
    },
  })
  @ApiListCursorModeQuery()
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  async gewaehrleistungDue(
    @Query() query: GewaehrleistungDueListQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    if (query.pagination === 'cursor' || query.cursor) {
      return this.gewaehrleistungDueCursorList.findAllWithCursor(
        query,
        scopeContext,
      );
    }
    const list = await this.gewaehrleistungDueList.list(query);
    return {
      ...list,
      data: await this.gewaehrleistungDueContact.withPhoneConsent(
        await this.tenantContext.getTenantId(),
        list.data,
      ),
    };
  }

  @Get(':vehicleId')
  detail(@Param('vehicleId') vehicleId: string) {
    return this.costVisibility.project(this.stock.detail(vehicleId));
  }

  @Patch(':vehicleId')
  patch(
    @Param('vehicleId') vehicleId: string,
    @Body() dto: PatchVehicleStockDto,
  ) {
    return this.costVisibility.project(this.stock.patch(vehicleId, dto));
  }

  @Get(':vehicleId/move-targets')
  @ApiOkResponse({ type: VehicleMoveTargetsDto })
  moveTargets(@Param('vehicleId') vehicleId: string) {
    return this.moves.listMoveTargets(vehicleId);
  }

  @Post(':vehicleId/move-site')
  moveSite(
    @Param('vehicleId') vehicleId: string,
    @Body() dto: MoveVehicleSiteDto,
  ) {
    return this.costVisibility.project(
      this.moves.moveAcrossSites(vehicleId, dto),
    );
  }

  @Post(':vehicleId/costs')
  @ApiOperation({ summary: 'Book external cost on a stock vehicle' })
  createCost(
    @Param('vehicleId') vehicleId: string,
    @Body() dto: CreateVehicleCostDto,
  ) {
    return this.costVisibility.projectCostEntry(
      this.costs.create(vehicleId, dto),
    );
  }

  @Post(':vehicleId/costs/:entryId/reverse')
  @ApiOperation({ summary: 'Cancel (storno) a booked external cost entry' })
  reverseCost(
    @Param('vehicleId') vehicleId: string,
    @Param('entryId') entryId: string,
  ) {
    return this.costVisibility.projectCostEntry(
      this.costs.reverse(vehicleId, entryId),
    );
  }
}
