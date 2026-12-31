import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PurchaseInvoiceService } from './purchase-invoice.service.js';
import { ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import {
  LinkableVehiclePurchaseDto,
  UnbilledReceiptItemDto,
} from './dto/purchase-invoice-response.dto.js';

@UseGuards(PermissionGuard)
@Controller('vendors')
export class VendorUnbilledController {
  constructor(private readonly service: PurchaseInvoiceService) {}

  @Get(':vendorId/unbilled-receipts')
  @ApiQuery({ name: 'invoiceId', required: false, type: String })
  @ApiOkResponse({ type: [UnbilledReceiptItemDto] })
  @ApiQuery({ name: 'legalEntityId', required: false, type: String })
  @ApiQuery({ name: 'purchaseOrderId', required: false, type: String })
  getUnbilledReceipts(
    @Param('vendorId') vendorId: string,
    @Query('invoiceId') invoiceId?: string,
    @Query('legalEntityId') legalEntityId?: string,
    @Query('purchaseOrderId') purchaseOrderId?: string,
  ) {
    return this.service.getUnbilledReceipts(
      vendorId,
      invoiceId,
      legalEntityId,
      purchaseOrderId,
    );
  }

  /** AUT-4881: received cars of this supplier that no bill, payment or export has settled yet. */
  @Get(':vendorId/vehicle-purchases')
  @ApiQuery({ name: 'invoiceId', required: false, type: String })
  @ApiQuery({ name: 'legalEntityId', required: false, type: String })
  @ApiOkResponse({ type: [LinkableVehiclePurchaseDto] })
  getVehiclePurchases(
    @Param('vendorId') vendorId: string,
    @Query('invoiceId') invoiceId?: string,
    @Query('legalEntityId') legalEntityId?: string,
  ) {
    return this.service.getLinkableVehiclePurchases(
      vendorId,
      invoiceId,
      legalEntityId,
    );
  }
}
