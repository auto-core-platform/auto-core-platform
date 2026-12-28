import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { SalesOrderCheckoutDto } from './dto/sales-order-checkout.dto.js';
import { SalesOrderCheckoutService } from './sales-order-checkout.service.js';

@Controller('sales-orders')
@UseGuards(PermissionGuard)
export class SalesOrderCheckoutController {
  constructor(private readonly checkouts: SalesOrderCheckoutService) {}

  @Get(':id/checkout')
  @ApiOperation({
    summary:
      'What "Kassieren" takes for this order: recipient, gross, down payments, amount and payment way (AUT-4731)',
  })
  @ApiOkResponse({ type: SalesOrderCheckoutDto })
  checkout(@Param('id', ResourceIdPipe) id: string) {
    return this.checkouts.preview(id);
  }
}
