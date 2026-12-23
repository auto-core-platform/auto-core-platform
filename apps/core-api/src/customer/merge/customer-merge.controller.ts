import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  CustomerMergePreviewDto,
  CustomerMergeResultDto,
  MergeCustomerDto,
} from './customer-merge.dto.js';
import { CustomerMergeService } from './customer-merge.service.js';

/** `:id` is the record that is merged away; the target stays (AUT-2821). */
@Controller('customers/:id/merge')
@UseGuards(PermissionGuard)
export class CustomerMergeController {
  constructor(private readonly merges: CustomerMergeService) {}

  @Get('preview')
  @ApiQuery({ name: 'targetCustomerId', required: true, type: String })
  @ApiOkResponse({ type: CustomerMergePreviewDto })
  preview(
    @Param('id') id: string,
    @Query('targetCustomerId') targetCustomerId: string,
  ) {
    return this.merges.preview(id, targetCustomerId);
  }

  @Post()
  @HttpCode(200)
  @ApiOkResponse({ type: CustomerMergeResultDto })
  merge(@Param('id') id: string, @Body() dto: MergeCustomerDto) {
    return this.merges.merge(id, dto);
  }
}
