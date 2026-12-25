import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  EInvoiceRecipientDto,
  EInvoiceRecipientsResponseDto,
  EInvoiceSellerResponseDto,
  InvoiceEInvoiceResponseDto,
  UpdateEInvoiceSellerDto,
  UpdateInvoiceEInvoiceDto,
  UpsertEInvoiceRecipientDto,
} from './dto/e-invoice.dto.js';
import { EInvoiceRecipientService } from './e-invoice-recipient.service.js';
import { EInvoiceSellerService } from './e-invoice-seller.service.js';

@ApiTags('e-invoicing')
@UseGuards(PermissionGuard)
@Controller()
export class EInvoiceController {
  constructor(
    private readonly sellers: EInvoiceSellerService,
    private readonly recipients: EInvoiceRecipientService,
  ) {}

  @Get('legal-entities/:id/e-invoicing')
  @ApiOkResponse({ type: EInvoiceSellerResponseDto })
  getSeller(@Param('id', ResourceIdPipe) id: string) {
    return this.sellers.get(id);
  }

  @Patch('legal-entities/:id/e-invoicing')
  @ApiOkResponse({ type: EInvoiceSellerResponseDto })
  updateSeller(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateEInvoiceSellerDto,
  ) {
    return this.sellers.update(id, dto);
  }

  @Get('customers/:id/e-invoice-recipient')
  @ApiOkResponse({ type: EInvoiceRecipientsResponseDto })
  listRecipients(@Param('id', ResourceIdPipe) id: string) {
    return this.recipients.list(id);
  }

  @Put('customers/:id/e-invoice-recipient')
  @ApiOkResponse({ type: EInvoiceRecipientDto })
  upsertRecipient(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpsertEInvoiceRecipientDto,
  ) {
    return this.recipients.upsert(id, dto);
  }

  @Get('invoices/:id/e-invoice-recipient')
  @ApiQuery({ name: 'customerId', required: false, type: String })
  @ApiOkResponse({ type: InvoiceEInvoiceResponseDto })
  getInvoiceRecipient(
    @Param('id', ResourceIdPipe) id: string,
    @Query('customerId') customerId?: string,
  ) {
    return this.recipients.getForInvoice(id, customerId || undefined);
  }

  @Patch('invoices/:id/e-invoice-recipient')
  @ApiOkResponse({ type: InvoiceEInvoiceResponseDto })
  updateInvoiceRecipient(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateInvoiceEInvoiceDto,
  ) {
    return this.recipients.updateForInvoice(id, dto);
  }
}
