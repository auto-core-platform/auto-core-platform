import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  BulkServiceAdvisorDto,
  BulkServiceAdvisorResponseDto,
} from './dto/bulk-service-advisor.dto.js';
import { WorkshopOrderServiceAdvisorService } from './workshop-order-service-advisor.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/orders/service-advisor')
export class WorkshopOrderServiceAdvisorController {
  constructor(
    private readonly serviceAdvisors: WorkshopOrderServiceAdvisorService,
  ) {}

  @Post('bulk')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Give several workshop orders to another service advisor',
  })
  @ApiOkResponse({ type: BulkServiceAdvisorResponseDto })
  assign(@Body() dto: BulkServiceAdvisorDto) {
    return this.serviceAdvisors.assign(dto);
  }
}
