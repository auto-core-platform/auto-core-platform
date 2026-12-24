import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { CustomerAdvertisingBlockService } from './customer-advertising-block.service.js';
import { assertConsentLedgerAccess } from './customer-consent.controller-context.js';
import {
  AdvertisingBlockResponseDto,
  RemoveAdvertisingBlockDto,
} from './dto/customer-advertising-block.dto.js';

@Controller('customers')
@UseGuards(PermissionGuard)
export class CustomerAdvertisingBlockController {
  constructor(
    private readonly blocks: CustomerAdvertisingBlockService,
    private readonly tenantContext: TenantContextService,
  ) {}

  @Get(':id/advertising-block')
  @ApiOkResponse({ type: AdvertisingBlockResponseDto })
  get(@Param('id') customerId: string) {
    assertConsentLedgerAccess(this.tenantContext);
    return this.blocks.getState(customerId);
  }

  @Post(':id/advertising-block')
  @ApiCreatedResponse({ type: AdvertisingBlockResponseDto })
  set(@Param('id') customerId: string) {
    assertConsentLedgerAccess(this.tenantContext);
    return this.blocks.setAdvertisingBlock(customerId);
  }

  @Post(':id/advertising-block/remove')
  @ApiCreatedResponse({ type: AdvertisingBlockResponseDto })
  remove(
    @Param('id') customerId: string,
    @Body() body: RemoveAdvertisingBlockDto,
  ) {
    assertConsentLedgerAccess(this.tenantContext);
    return this.blocks.removeAdvertisingBlock(customerId, body);
  }

  @Post(':id/privacy-objection/remove')
  @ApiCreatedResponse({ type: AdvertisingBlockResponseDto })
  liftPrivacyObjection(
    @Param('id') customerId: string,
    @Body() body: RemoveAdvertisingBlockDto,
  ) {
    assertConsentLedgerAccess(this.tenantContext);
    return this.blocks.liftPrivacyObjection(customerId, body);
  }
}
