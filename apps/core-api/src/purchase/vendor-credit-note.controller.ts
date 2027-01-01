import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  CreateVendorCreditNoteDto,
  ExpectedSupplierCreditListDto,
  OffsetVendorCreditNoteDto,
  SetVendorCreditCostTypeDto,
  VendorCreditCostTypeProposalDto,
  VendorCreditCostTypeProposalQueryDto,
  VendorCreditNoteListResponseDto,
  VendorCreditNoteResponseDto,
} from './dto/vendor-credit-note.dto.js';
import { PurchaseInvoiceDocumentUploadInterceptor } from './purchase-invoice-document-upload.interceptor.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from './purchase-invoice-document.helpers.js';
import { VendorCreditNoteService } from './vendor-credit-note.service.js';

// A repeated query parameter arrives as an array: treated as not sent.
function single(value?: string): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function positiveInt(value?: string): number | undefined {
  const parsed = Number(single(value));
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

@UseGuards(PermissionGuard)
@Controller('vendor-credit-notes')
export class VendorCreditNoteController {
  constructor(private readonly service: VendorCreditNoteService) {}

  @Get()
  @ApiOperation({ summary: 'Supplier credit notes (AUT-2779)' })
  @ApiQuery({ name: 'vendorId', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'openOnly', required: false, schema: { type: 'boolean' } })
  @ApiQuery({ name: 'forBillId', required: false, schema: { type: 'string' } })
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100 },
  })
  @ApiOkResponse({ type: VendorCreditNoteListResponseDto })
  list(
    @Query('vendorId') vendorId?: string,
    @Query('openOnly') openOnly?: string,
    @Query('forBillId') forBillId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.service.list({
      vendorId: single(vendorId),
      openOnly: openOnly === 'true',
      forBillId: single(forBillId),
      page: positiveInt(page),
      pageSize: positiveInt(pageSize),
    });
  }

  @Get('expected')
  @ApiOperation({
    summary: 'Credits expected from complaints and not yet covered (AUT-4594)',
  })
  @ApiQuery({ name: 'vendorId', required: false, schema: { type: 'string' } })
  @ApiOkResponse({ type: ExpectedSupplierCreditListDto })
  expected(@Query('vendorId') vendorId?: string) {
    return this.service.listExpected(single(vendorId));
  }

  @Get('cost-type-proposal')
  @ApiOperation({
    summary: 'Cost type a credit note takes over from its bill (AUT-4885)',
  })
  @ApiOkResponse({ type: VendorCreditCostTypeProposalDto })
  costTypeProposal(@Query() query: VendorCreditCostTypeProposalQueryDto) {
    return this.service.proposeCostType(query);
  }

  @Patch(':id/cost-type')
  @ApiOperation({
    summary: 'Change the cost type of a credit note that is not exported yet',
  })
  @ApiOkResponse({ type: VendorCreditNoteResponseDto })
  setCostType(
    @Param('id') id: string,
    @Body() dto: SetVendorCreditCostTypeDto,
  ) {
    return this.service.setCostType(id, dto.costType);
  }

  @Post()
  @UseInterceptors(
    PurchaseInvoiceDocumentUploadInterceptor,
    FileInterceptor('file', {
      limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: CreateVendorCreditNoteDto })
  @ApiOperation({
    summary: 'Record a supplier credit note with its document (PDF, JPG, PNG)',
  })
  @ApiCreatedResponse({ type: VendorCreditNoteResponseDto })
  create(
    @Body() dto: CreateVendorCreditNoteDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.service.create(dto, file);
  }

  @Get(':id/document')
  @ApiOperation({ summary: 'Open the supplier credit note document' })
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadDocument(@Param('id') id: string, @Res() res: Response) {
    const { stream, filename, contentType, contentLength } =
      await this.service.download(id);
    res.set({
      'Content-Type': contentType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    if (contentLength != null) {
      res.set('Content-Length', contentLength.toString());
    }
    await pipeline(stream, res);
  }

  @Post(':id/offsets')
  @ApiOperation({ summary: 'Set part of the credit against a posted bill' })
  @ApiCreatedResponse({ type: VendorCreditNoteResponseDto })
  offset(@Param('id') id: string, @Body() dto: OffsetVendorCreditNoteDto) {
    return this.service.offset(id, dto);
  }
}
