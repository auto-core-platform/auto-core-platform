import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOperation } from '@nestjs/swagger';

import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  CreateFreeInvoiceDto,
  FreeInvoiceDraftResponseDto,
} from './dto/create-free-invoice.dto.js';
import { FreeInvoiceService } from './free-invoice.service.js';

@Controller('sales/free-invoices')
@UseGuards(PermissionGuard)
export class FreeInvoiceController {
  constructor(private readonly freeInvoices: FreeInvoiceService) {}

  @Post()
  @ApiOperation({ summary: 'Empty invoice draft for a customer, no order' })
  @ApiCreatedResponse({ type: FreeInvoiceDraftResponseDto })
  create(@Body() body: CreateFreeInvoiceDto) {
    return this.freeInvoices.createDraft(body.customerId);
  }
}
