import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  ListWarrantyClaimOverviewQueryDto,
  WarrantyClaimOverviewResponseDto,
} from './dto/warranty-claim-overview.dto.js';
import { WarrantyClaimOverviewService } from './warranty-claim-overview.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/warranty-claims')
export class WarrantyClaimOverviewController {
  constructor(private readonly overview: WarrantyClaimOverviewService) {}

  @Get()
  @ApiOkResponse({ type: WarrantyClaimOverviewResponseDto })
  list(@Query() query: ListWarrantyClaimOverviewQueryDto) {
    return this.overview.list(query);
  }
}
