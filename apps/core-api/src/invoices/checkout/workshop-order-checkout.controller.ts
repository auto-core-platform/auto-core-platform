import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { WorkshopOrderCheckoutDto } from './workshop-order-checkout.dto.js';
import { WorkshopOrderCheckoutService } from './workshop-order-checkout.service.js';

@Controller('invoices')
@UseGuards(PermissionGuard)
export class WorkshopOrderCheckoutController {
  constructor(private readonly checkouts: WorkshopOrderCheckoutService) {}

  @Get('workshop-orders/:orderId/checkout')
  @ApiOperation({
    summary:
      'What "Abrechnen und kassieren" does for a workshop order: customer share, payment way, open drafts and checks (AUT-4738)',
  })
  @ApiOkResponse({ type: WorkshopOrderCheckoutDto })
  checkout(@Param('orderId', ResourceIdPipe) orderId: string) {
    return this.checkouts.preview(orderId);
  }
}
