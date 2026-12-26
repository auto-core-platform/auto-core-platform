import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { VendorBankMaskInterceptor } from '../vendor/vendor-bank-mask.interceptor.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PurchaseService } from './purchase.service.js';
import { PurchaseReplacementService } from './purchase-replacement.service.js';
import { PurchaseOrderResponseDto } from './dto/purchase-order-response.dto.js';
import {
  CreateReplacementDto,
  ReplacementPreviewDto,
  ReplacementPreviewQueryDto,
} from './dto/purchase-replacement.dto.js';

@UseInterceptors(VendorBankMaskInterceptor)
@Controller('purchase-orders')
@UseGuards(PermissionGuard)
export class PurchaseReplacementController {
  constructor(
    private readonly replacements: PurchaseReplacementService,
    private readonly purchaseService: PurchaseService,
  ) {}

  @Get(':id/items/:itemId/replacement-preview')
  @ApiOperation({
    summary: 'Successor, typed article and customer price for a replacement',
  })
  @ApiOkResponse({ type: ReplacementPreviewDto })
  preview(
    @Param('id', ResourceIdPipe) orderId: string,
    @Param('itemId', ResourceIdPipe) itemId: string,
    @Query() query: ReplacementPreviewQueryDto,
  ) {
    return this.replacements.preview(orderId, itemId, query.number);
  }

  @Post(':id/replacements')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Confirm that the supplier replaced ordered part numbers',
  })
  @ApiCreatedResponse({ type: PurchaseOrderResponseDto })
  async replace(
    @Param('id', ResourceIdPipe) orderId: string,
    @Body() dto: CreateReplacementDto,
  ) {
    await this.replacements.replace(orderId, dto);
    return this.purchaseService.findOne(orderId);
  }

  @Delete(':id/replacements/:replacementId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Undo a replacement before the new part was received',
  })
  @ApiNoContentResponse()
  undo(
    @Param('id', ResourceIdPipe) orderId: string,
    @Param('replacementId', ResourceIdPipe) replacementId: string,
  ) {
    return this.replacements.undo(orderId, replacementId);
  }
}
