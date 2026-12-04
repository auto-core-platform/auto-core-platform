import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { LaborService } from './labor.service.js';
import { LaborCategoryService } from './labor-category.service.js';
import {
  CreateLaborCategoryDto,
  LaborCategoriesResponseDto,
  UpdateLaborCategoryDto,
} from './dto/labor-category.dto.js';
import {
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

@ApiTags('labor')
@Controller('labor')
export class LaborController {
  constructor(
    private readonly laborService: LaborService,
    private readonly laborCategoryService: LaborCategoryService,
  ) {}

  @Get('search')
  @ApiOkResponse({ type: LaborOperationSearchResponseDto })
  @ApiQuery({ name: 'q', required: true, schema: { type: 'string' } })
  @ApiQuery({
    name: 'workshopOrderId',
    required: true,
    schema: { type: 'string' },
  })
  @ApiQuery({
    name: 'makeBrandId',
    required: false,
    schema: { type: 'integer' },
  })
  search(
    @Query('q') query?: string,
    @Query('workshopOrderId') workshopOrderId?: string,
    @Query('makeBrandId') makeBrandId?: string,
  ) {
    const parsedMakeBrandId = makeBrandId ? Number(makeBrandId) : undefined;
    if (
      parsedMakeBrandId !== undefined &&
      !Number.isInteger(parsedMakeBrandId)
    ) {
      throw new BadRequestException('makeBrandId must be an integer');
    }
    return this.laborService.search(query, workshopOrderId, parsedMakeBrandId);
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
    return this.laborService.resolve(id, query.vehicleId, query.customerId);
  }

  @Post('operations')
  @ApiCreatedResponse({ type: LaborOperationResponseDto })
  createOperation(@Body() dto: CreateLaborOperationDto) {
    return this.laborService.create(dto);
  }

  @Patch('operations/:id')
  @ApiOkResponse({ type: LaborOperationResponseDto })
  updateOperation(
    @Param('id') id: string,
    @Body() dto: UpdateLaborOperationDto,
  ) {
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
  createCategory(@Body() dto: CreateLaborCategoryDto) {
    return this.laborCategoryService.create(dto);
  }

  @Patch('categories/:id')
  @ApiOkResponse({
    schema: { type: 'object' },
  })
  updateCategory(@Param('id') id: string, @Body() dto: UpdateLaborCategoryDto) {
    return this.laborCategoryService.update(id, dto);
  }

  @Delete('categories/:id')
  removeCategory(@Param('id') id: string) {
    return this.laborCategoryService.remove(id);
  }
}
