import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PurchaseInvoiceService } from './purchase-invoice.service.js';
import { ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import { UnbilledReceiptItemDto } from './dto/purchase-invoice-response.dto.js';

@UseGuards(PermissionGuard)
@Controller('vendors')
export class VendorUnbilledController {
  constructor(private readonly service: PurchaseInvoiceService) {}

  @Get(':vendorId/unbilled-receipts')
  @ApiQuery({ name: 'invoiceId', required: false, type: String })
  @ApiOkResponse({ type: [UnbilledReceiptItemDto] })
  getUnbilledReceipts(
    @Param('vendorId') vendorId: string,
    @Query('invoiceId') invoiceId?: string,
  ) {
    return this.service.getUnbilledReceipts(vendorId, invoiceId);
  }
}
