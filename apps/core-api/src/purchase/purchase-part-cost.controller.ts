import {
  Controller,
  Get,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PurchasePriceInterceptor } from '../permissions/purchase-price-visibility.js';
import { PurchasePartCostDto } from './dto/purchase-part-cost.dto.js';
import { PurchasePartCostService } from './purchase-part-cost.service.js';

/** Two routes, because ordering and billing are granted apart. */
@Controller()
@UseGuards(PermissionGuard)
@UseInterceptors(PurchasePriceInterceptor)
export class PurchasePartCostController {
  constructor(private readonly service: PurchasePartCostService) {}

  @Get('purchase-order-part-costs')
  @ApiQuery({
    name: 'itemIds',
    required: true,
    type: String,
    description: 'Comma-separated catalog item ids, at most 100',
  })
  @ApiOkResponse({ type: [PurchasePartCostDto] })
  forOrder(@Query('itemIds') itemIds: string) {
    return this.service.find(itemIds);
  }

  @Get('purchase-invoice-part-costs')
  @ApiQuery({
    name: 'itemIds',
    required: true,
    type: String,
    description: 'Comma-separated catalog item ids, at most 100',
  })
  @ApiOkResponse({ type: [PurchasePartCostDto] })
  forInvoice(@Query('itemIds') itemIds: string) {
    return this.service.find(itemIds);
  }
}
