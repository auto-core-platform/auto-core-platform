import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../customer/customer-create-idempotency.service.js';
import { VendorBankMaskInterceptor } from '../../vendor/vendor-bank-mask.interceptor.js';
import {
  DeliveryTargetsDto,
  DeliveryVendorDto,
  OpenDeliveryDto,
  ReceiveDeliveryDto,
  ReceivedDeliveryDto,
} from './purchase-delivery.dto.js';
import { PurchaseDeliveryService } from './purchase-delivery.service.js';

@UseInterceptors(VendorBankMaskInterceptor)
@Controller('purchase-deliveries')
@UseGuards(PermissionGuard)
export class PurchaseDeliveryController {
  constructor(private readonly deliveries: PurchaseDeliveryService) {}

  @Get('vendors')
  @ApiOperation({ summary: 'Suppliers with open purchase orders' })
  @ApiOkResponse({ type: [DeliveryVendorDto] })
  listVendors() {
    return this.deliveries.listVendors();
  }

  @Get('open')
  @ApiOperation({ summary: 'Open orders of one supplier with target bins' })
  @ApiOkResponse({ type: OpenDeliveryDto })
  openDelivery(@Query('vendorId', ResourceIdPipe) vendorId: string) {
    return this.deliveries.openDelivery(vendorId);
  }

  @Get('targets')
  @ApiOperation({ summary: 'Target bins of the lines of one purchase order' })
  @ApiOkResponse({ type: DeliveryTargetsDto })
  orderTargets(@Query('orderId', ResourceIdPipe) orderId: string) {
    return this.deliveries.orderTargets(orderId);
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Receive one delivery across several orders of one supplier',
  })
  @ApiCreatedResponse({ type: ReceivedDeliveryDto })
  @ApiHeader({ name: IDEMPOTENCY_KEY_HEADER, required: false })
  receive(
    @Body() dto: ReceiveDeliveryDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.deliveries.receive(dto, idempotencyKey);
  }
}
