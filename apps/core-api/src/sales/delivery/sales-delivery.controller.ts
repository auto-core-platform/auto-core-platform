import {
  Body,
  Controller,
  Headers,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiHeader, ApiOperation } from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { HandOverSalesOrderDto } from './dto/hand-over-sales-order.dto.js';
import { SalesDeliveryResponseDto } from './dto/sales-delivery-response.dto.js';
import { SalesDeliveryService } from './sales-delivery.service.js';

@Controller('sales-orders')
@UseGuards(PermissionGuard)
export class SalesDeliveryController {
  constructor(private readonly deliveries: SalesDeliveryService) {}

  @Post(':id/hand-over')
  @ApiOperation({
    summary:
      'Hand the order over with a delivery note: books the stock out and freezes the prices, without an invoice (AUT-4530)',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'The same key returns the same delivery and books nothing.',
  })
  @ApiCreatedResponse({ type: SalesDeliveryResponseDto })
  handOver(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: HandOverSalesOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<SalesDeliveryResponseDto> {
    return this.deliveries.handOver(id, dto, idempotencyKey);
  }
}
