import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { IDEMPOTENCY_KEY_HEADER } from '../../customer/customer-create-idempotency.service.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  CheckDirectReceiptDto,
  CheckDirectReceiptResponseDto,
  CreateDirectReceiptDto,
  DirectReceiptResponseDto,
} from './direct-receipt.dto.js';
import { DirectReceiptService } from './direct-receipt.service.js';

@Controller('purchase-orders/direct-receipt')
@UseGuards(PermissionGuard)
export class DirectReceiptController {
  constructor(private readonly directReceipt: DirectReceiptService) {}

  @Post('check')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Open orders with the same parts and an earlier receipt with the same delivery note number',
  })
  @ApiOkResponse({ type: CheckDirectReceiptResponseDto })
  check(@Body() dto: CheckDirectReceiptDto) {
    return this.directReceipt.check(dto);
  }

  @Post()
  @ApiOperation({
    summary: 'Goods receipt without a purchase order',
  })
  @ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: false,
    description: 'Optional. The same key with the same body books once.',
  })
  @ApiCreatedResponse({ type: DirectReceiptResponseDto })
  create(
    @Body() dto: CreateDirectReceiptDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.directReceipt.create(dto, idempotencyKey);
  }
}
