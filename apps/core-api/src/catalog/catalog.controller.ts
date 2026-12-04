import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import {
  ApiExtraModels,
  ApiConflictResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CatalogService } from './catalog.service.js';
import { CatalogExternalService } from './catalog-external.service.js';
import { CatalogSearchResponseDto } from './dto/catalog-search.dto.js';
import {
  CatalogAssemblyGroupsResponseDto,
  CatalogExternalLaborItemDto,
  CatalogExternalPartsItemDto,
  CatalogExternalSearchResponseDto,
} from './dto/catalog-external-search.dto.js';
import {
  CatalogAssemblyGroupsQueryDto,
  CatalogExternalSearchQueryDto,
} from './dto/catalog-external-search-query.dto.js';

@ApiTags('catalog')
@ApiExtraModels(CatalogExternalPartsItemDto, CatalogExternalLaborItemDto)
@Controller('catalog')
export class CatalogController {
  constructor(
    private readonly catalogService: CatalogService,
    private readonly catalogExternalService: CatalogExternalService,
  ) {}

  @Get('search')
  @ApiOkResponse({ type: CatalogSearchResponseDto })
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
    @Query('q') query: string,
    @Query('workshopOrderId') workshopOrderId: string,
    @Query('makeBrandId') makeBrandId?: string,
  ) {
    const parsedMakeBrandId = makeBrandId ? Number(makeBrandId) : undefined;
    if (
      parsedMakeBrandId !== undefined &&
      !Number.isInteger(parsedMakeBrandId)
    ) {
      throw new BadRequestException('makeBrandId must be an integer');
    }
    return this.catalogService.search(
      query,
      workshopOrderId,
      parsedMakeBrandId,
    );
  }

  @Get('external/search')
  @ApiOkResponse({ type: CatalogExternalSearchResponseDto })
  @ApiUnauthorizedResponse({ description: 'Unauthorized' })
  @ApiConflictResponse({ description: 'Workshop context conflict' })
  externalSearch(@Query() query: CatalogExternalSearchQueryDto) {
    return this.catalogExternalService.search(query);
  }

  @Get('external/assembly-groups')
  @ApiOkResponse({ type: CatalogAssemblyGroupsResponseDto })
  externalAssemblyGroups(@Query() query: CatalogAssemblyGroupsQueryDto) {
    return this.catalogExternalService.listAssemblyGroups(query);
  }
}
