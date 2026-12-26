import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  OrderFormatResponseDto,
  OrderPreviewResponseDto,
  OrderPreviewSourceDto,
  OrderSettingResponseDto,
  PreviewOrderFormatDto,
  SaveOrderFormatDto,
  SaveOrderSettingDto,
} from '../dto/order-file.dto.js';
import { OrderSetupService } from './order-setup.service.js';

@Controller('order-setup')
@UseGuards(PermissionGuard)
export class OrderSetupController {
  constructor(private readonly setup: OrderSetupService) {}

  @Get('formats')
  @ApiOkResponse({ type: [OrderFormatResponseDto] })
  listFormats() {
    return this.setup.listFormats();
  }

  @Post('formats')
  @ApiOkResponse({ type: OrderFormatResponseDto })
  @HttpCode(200)
  createFormat(@Body() dto: SaveOrderFormatDto) {
    return this.setup.saveFormat(dto);
  }

  @Put('formats/:id')
  @ApiOkResponse({ type: OrderFormatResponseDto })
  updateFormat(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SaveOrderFormatDto,
  ) {
    return this.setup.saveFormat(dto, id);
  }

  @Delete('formats/:id')
  @HttpCode(204)
  @ApiNoContentResponse()
  removeFormat(@Param('id', ResourceIdPipe) id: string) {
    return this.setup.removeFormat(id);
  }

  @Post('preview')
  @HttpCode(200)
  @ApiOkResponse({ type: OrderPreviewResponseDto })
  preview(@Body() dto: PreviewOrderFormatDto) {
    return this.setup.preview(dto.spec, dto.purchaseOrderId);
  }

  @Get('preview-orders')
  @ApiQuery({ name: 'vendorId', required: true, schema: { type: 'string' } })
  @ApiOkResponse({ type: [OrderPreviewSourceDto] })
  previewOrders(@Query('vendorId', ResourceIdPipe) vendorId: string) {
    return this.setup.previewOrders(vendorId);
  }

  @Get('vendors/:vendorId/settings')
  @ApiOkResponse({ type: [OrderSettingResponseDto] })
  listSettings(@Param('vendorId', ResourceIdPipe) vendorId: string) {
    return this.setup.listSettings(vendorId);
  }

  @Put('vendors/:vendorId/settings')
  @ApiOkResponse({ type: [OrderSettingResponseDto] })
  saveSetting(
    @Param('vendorId', ResourceIdPipe) vendorId: string,
    @Body() dto: SaveOrderSettingDto,
  ) {
    return this.setup.saveSetting(vendorId, dto);
  }

  @Delete('vendors/:vendorId/settings/:id')
  @HttpCode(204)
  @ApiNoContentResponse()
  removeSetting(
    @Param('vendorId', ResourceIdPipe) vendorId: string,
    @Param('id', ResourceIdPipe) id: string,
  ) {
    return this.setup.removeSetting(vendorId, id);
  }
}
