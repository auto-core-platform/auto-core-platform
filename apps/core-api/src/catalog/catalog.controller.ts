import {
  UseGuards,
  Controller,
  Get,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiExtraModels,
  ApiConflictResponse,
  ApiOkResponse,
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

import {
  ApiLaborSearchQuery,
  LaborSearch,
  type LaborSearchParams,
} from '../labor/labor-search-query.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PurchasePriceInterceptor } from '../permissions/purchase-price-visibility.js';

@ApiTags('catalog')
@ApiExtraModels(CatalogExternalPartsItemDto, CatalogExternalLaborItemDto)
@Controller('catalog')
@UseGuards(PermissionGuard)
@UseInterceptors(PurchasePriceInterceptor)
export class CatalogController {
  constructor(
    private readonly catalogService: CatalogService,
    private readonly catalogExternalService: CatalogExternalService,
  ) {}

  @Get('search')
  @ApiOkResponse({ type: CatalogSearchResponseDto })
  @ApiLaborSearchQuery()
  search(
    @LaborSearch() { query, workshopOrderId, makeBrandId }: LaborSearchParams,
  ) {
    return this.catalogService.search(
      query ?? '',
      workshopOrderId ?? '',
      makeBrandId,
    );
  }

  @Get('external/search')
  @ApiOkResponse({ type: CatalogExternalSearchResponseDto })
  @ApiUnauthorizedResponse({ description: 'Unauthorized' })
  @ApiConflictResponse({ description: 'Workshop context conflict' })
  @ApiBadGatewayResponse({ description: 'Catalog provider unavailable' })
  externalSearch(@Query() query: CatalogExternalSearchQueryDto) {
    return this.catalogExternalService.search(query);
  }

  @Get('external/assembly-groups')
  @ApiOkResponse({ type: CatalogAssemblyGroupsResponseDto })
  @ApiBadGatewayResponse({ description: 'Catalog provider unavailable' })
  externalAssemblyGroups(@Query() query: CatalogAssemblyGroupsQueryDto) {
    return this.catalogExternalService.listAssemblyGroups(query);
  }
}
