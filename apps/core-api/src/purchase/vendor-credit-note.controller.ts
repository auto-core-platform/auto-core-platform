import {
  Body,
  Controller,
  Get,
  Param,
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
  OffsetVendorCreditNoteDto,
  VendorCreditNoteResponseDto,
} from './dto/vendor-credit-note.dto.js';
import { PurchaseInvoiceDocumentUploadInterceptor } from './purchase-invoice-document-upload.interceptor.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from './purchase-invoice-document.helpers.js';
import { VendorCreditNoteService } from './vendor-credit-note.service.js';

@UseGuards(PermissionGuard)
@Controller('vendor-credit-notes')
export class VendorCreditNoteController {
  constructor(private readonly service: VendorCreditNoteService) {}

  @Get()
  @ApiOperation({ summary: 'Supplier credit notes (AUT-2779)' })
  @ApiQuery({ name: 'vendorId', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'openOnly', required: false, schema: { type: 'boolean' } })
  @ApiOkResponse({ type: [VendorCreditNoteResponseDto] })
  list(
    @Query('vendorId') vendorId?: string,
    @Query('openOnly') openOnly?: string,
  ) {
    return this.service.list({
      // A repeated query parameter arrives as an array: treated as not sent.
      vendorId: typeof vendorId === 'string' ? vendorId : undefined,
      openOnly: openOnly === 'true',
    });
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
