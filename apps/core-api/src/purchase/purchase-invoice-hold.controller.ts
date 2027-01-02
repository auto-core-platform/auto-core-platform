import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOperation } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  ReleasePurchaseInvoiceHoldDto,
  SetPurchaseInvoiceHoldDto,
} from './dto/purchase-invoice-hold.dto.js';
import { PurchaseInvoiceHoldService } from './purchase-invoice-hold.service.js';

@UseGuards(PermissionGuard)
@Controller('purchase-invoices/:id/hold')
export class PurchaseInvoiceHoldController {
  constructor(private readonly holds: PurchaseInvoiceHoldService) {}

  @Put()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Mark a draft or open bill "do not pay" (AUT-4911)',
  })
  @ApiNoContentResponse()
  set(
    @Param('id') id: string,
    @Body() dto: SetPurchaseInvoiceHoldDto,
  ): Promise<void> {
    return this.holds.set(id, dto);
  }

  @Post('release')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove the "do not pay" mark of a bill' })
  @ApiNoContentResponse()
  release(
    @Param('id') id: string,
    @Body() dto: ReleasePurchaseInvoiceHoldDto,
  ): Promise<void> {
    return this.holds.clear(id, dto.note);
  }
}
