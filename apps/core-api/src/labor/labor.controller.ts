import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { LaborService } from './labor.service.js';
import { LaborCategoryService } from './labor-category.service.js';
import { LaborCategoryAccess } from './labor-category-access.js';
import { LaborCostRateAccess } from './labor-cost-rate-access.js';
import { LaborPriceGroupService } from './labor-price-group.service.js';
import {
  CreateLaborPriceGroupDto,
  LaborPriceGroupRateImpactQueryDto,
  LaborPriceGroupRateImpactResponseDto,
  LaborPriceGroupResponseDto,
  LaborPriceGroupsResponseDto,
  UpdateLaborPriceGroupDto,
} from './dto/labor-price-group.dto.js';
import {
  CreateLaborCategoryDto,
  LaborCategoriesResponseDto,
  UpdateLaborCategoryDto,
} from './dto/labor-category.dto.js';
import {
  BulkLaborOperationRateDto,
  BulkLaborOperationRateResponseDto,
  CreateLaborOperationDto,
  LaborOperationResponseDto,
  ListLaborOperationsQueryDto,
  PaginatedLaborOperationsResponseDto,
  SoftDeleteResponseDto,
  UpdateLaborOperationDto,
  LaborOperationSearchResponseDto,
  ResolveLaborOperationQueryDto,
  ResolvedLaborOperationResponseDto,
} from './dto/labor-operation.dto.js';

import {
  ApiLaborSearchQuery,
  LaborSearch,
  type LaborSearchParams,
} from './labor-search-query.js';

@ApiTags('labor')
@UseGuards(PermissionGuard)
@Controller('labor')
export class LaborController {
  constructor(
    private readonly laborService: LaborService,
    private readonly laborCategoryService: LaborCategoryService,
    private readonly laborPriceGroupService: LaborPriceGroupService,
    private readonly costRateAccess: LaborCostRateAccess,
    private readonly categoryAccess: LaborCategoryAccess,
  ) {}

  @Get('search')
  @ApiOkResponse({ type: LaborOperationSearchResponseDto })
  @ApiLaborSearchQuery()
  search(
    @LaborSearch() { query, workshopOrderId, makeBrandId }: LaborSearchParams,
  ) {
    return this.laborService.search(query, workshopOrderId, makeBrandId);
  }

  // ── Labor Operations ──────────────────────────────────────────────────

  @Get('operations')
  @ApiOkResponse({ type: PaginatedLaborOperationsResponseDto })
  listOperations(@Query() query: ListLaborOperationsQueryDto) {
    return this.laborService.findAll(query);
  }

  @Get('operations/:id')
  @ApiOkResponse({ type: LaborOperationResponseDto })
  getOperation(@Param('id') id: string) {
    return this.laborService.findOne(id);
  }

  @Get('operations/:id/resolved')
  @ApiOkResponse({ type: ResolvedLaborOperationResponseDto })
  getResolvedOperation(
    @Param('id') id: string,
    @Query() query: ResolveLaborOperationQueryDto,
  ) {
    return this.laborService.resolve(
      id,
      query.vehicleId,
      query.customerId,
      query.date,
    );
  }

  @Post('operations')
  @ApiCreatedResponse({ type: LaborOperationResponseDto })
  async createOperation(@Body() dto: CreateLaborOperationDto) {
    await this.costRateAccess.assertMayWrite(dto.internalCost);
    return this.laborService.create(dto);
  }

  @Post('operations/bulk-rate')
  @ApiCreatedResponse({ type: BulkLaborOperationRateResponseDto })
  async bulkUpdateRate(@Body() dto: BulkLaborOperationRateDto) {
    if (dto.includeCategories) await this.categoryAccess.assertMayManage();
    return this.laborService.bulkUpdateRate(dto);
  }

  @Patch('operations/:id')
  @ApiOkResponse({ type: LaborOperationResponseDto })
  async updateOperation(
    @Param('id') id: string,
    @Body() dto: UpdateLaborOperationDto,
  ) {
    await this.costRateAccess.assertMayWrite(dto.internalCost);
    return this.laborService.update(id, dto);
  }

  @Delete('operations/:id')
  @ApiOkResponse({ type: SoftDeleteResponseDto })
  removeOperation(@Param('id') id: string) {
    return this.laborService.softDelete(id);
  }

  // ── Labor Categories ──────────────────────────────────────────────────

  @Get('categories')
  @ApiOkResponse({ type: LaborCategoriesResponseDto })
  getCategories() {
    return this.laborCategoryService.findAll();
  }

  @Post('categories')
  @ApiCreatedResponse({
    schema: { type: 'object' },
  })
  async createCategory(@Body() dto: CreateLaborCategoryDto) {
    await this.costRateAccess.assertMayWrite(dto.default_internal_cost_rate);
    return this.laborCategoryService.create(dto);
  }

  @Patch('categories/:id')
  @ApiOkResponse({
    schema: { type: 'object' },
  })
  async updateCategory(
    @Param('id') id: string,
    @Body() dto: UpdateLaborCategoryDto,
  ) {
    await this.costRateAccess.assertMayWrite(dto.default_internal_cost_rate);
    return this.laborCategoryService.update(id, dto);
  }

  @Delete('categories/:id')
  removeCategory(@Param('id') id: string) {
    return this.laborCategoryService.remove(id);
  }

  // ── Labor Price Groups (no delete: deactivate via is_active) ──────────

  @Get('price-groups')
  @ApiOkResponse({ type: LaborPriceGroupsResponseDto })
  listPriceGroups() {
    return this.laborPriceGroupService.findAll();
  }

  @Post('price-groups')
  @ApiCreatedResponse({ type: LaborPriceGroupResponseDto })
  createPriceGroup(@Body() dto: CreateLaborPriceGroupDto) {
    return this.laborPriceGroupService.create(dto);
  }

  @Get('price-groups/:id/rate-impact')
  @ApiOkResponse({ type: LaborPriceGroupRateImpactResponseDto })
  priceGroupRateImpact(
    @Param('id') id: string,
    @Query() query: LaborPriceGroupRateImpactQueryDto,
  ) {
    return this.laborPriceGroupService.rateImpact(
      id,
      query.hourly_rate,
      query.valid_from,
    );
  }

  @Patch('price-groups/:id')
  @ApiOkResponse({ type: LaborPriceGroupResponseDto })
  updatePriceGroup(
    @Param('id') id: string,
    @Body() dto: UpdateLaborPriceGroupDto,
  ) {
    return this.laborPriceGroupService.update(id, dto);
  }
}
