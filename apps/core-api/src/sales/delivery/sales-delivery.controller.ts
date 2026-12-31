import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { LocationResponseDto } from '../../inventory/dto/location-response.dto.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { HandOverSalesOrderDto } from './dto/hand-over-sales-order.dto.js';
import { ReturnSalesDeliveryDto } from './dto/return-sales-delivery.dto.js';
import { SalesDeliveryDetailDto } from './dto/sales-delivery-detail.dto.js';
import { SalesDeliveryResponseDto } from './dto/sales-delivery-response.dto.js';
import { SalesDeliveryReturnService } from './sales-delivery-return.service.js';
import { SalesDeliveryService } from './sales-delivery.service.js';

@Controller('sales-orders')
@UseGuards(PermissionGuard)
export class SalesDeliveryController {
  constructor(
    private readonly deliveries: SalesDeliveryService,
    private readonly returns: SalesDeliveryReturnService,
  ) {}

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

  @Post(':id/delivery/returns')
  @ApiOperation({
    summary:
      'Take goods of one delivery line back before billing: books them in at the original cost; when everything is back, the order is cancelled (AUT-4534)',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'The same key with the same body books nothing again.',
  })
  @ApiCreatedResponse({ type: SalesDeliveryDetailDto })
  returnGoods(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ReturnSalesDeliveryDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<SalesDeliveryDetailDto> {
    return this.returns.returnGoods(id, dto, idempotencyKey);
  }

  @Get(':id/delivery/return-bins')
  @ApiOperation({
    summary:
      'Active storage locations of the site of the delivery, for a return (AUT-4534)',
  })
  @ApiOkResponse({ type: [LocationResponseDto] })
  returnBins(@Param('id', ResourceIdPipe) id: string) {
    return this.returns.returnBins(id);
  }
}
