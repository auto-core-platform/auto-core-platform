import { PurchaseInvoiceDocumentUploadInterceptor } from './purchase-invoice-document-upload.interceptor.js';
import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  ParseIntPipe,
  Patch,
  Delete,
  Headers,
  HttpCode,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { VendorBankMaskInterceptor } from '../vendor/vendor-bank-mask.interceptor.js';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  getSchemaPath,
} from '@nestjs/swagger';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import { ApiListCursorModeQuery } from '../common/dto/list-cursor-query.decorator.js';
import { PurchaseInvoiceListService } from './purchase-invoice-list.service.js';
import {
  parsePurchaseInvoiceSortDirection,
  resolvePurchaseInvoiceOffsetPaging,
} from './purchase-invoice-list-cursor.js';
import { PurchaseInvoiceDocumentService } from './purchase-invoice-document.service.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from './purchase-invoice-document.helpers.js';
import { PURCHASE_DOCUMENT_MAX_PAGES } from './purchase-invoice-document-pages.js';
import { PurchaseInvoiceService } from './purchase-invoice.service.js';
import {
  AssignPurchaseInvoiceLegalEntityDto,
  CreatePurchaseInvoiceDto,
  UpdatePurchaseInvoiceDto,
  PostPurchaseInvoiceDto,
  ReturnPurchaseInvoiceDto,
} from './dto/create-purchase-invoice.dto.js';
import {
  PurchaseInvoiceCursorPageResponseDto,
  PurchaseInvoicePaginatedResponseDto,
  PurchaseInvoiceDocumentResponseDto,
  PurchaseInvoiceResponseDto,
  PurchaseInvoiceSummaryResponseDto,
  PurchasePostingLockResponseDto,
  PurchaseTaxPolicyResponseDto,
} from './dto/purchase-invoice-response.dto.js';
import {
  CancelPurchaseInvoiceDto,
  CancelPurchaseInvoicePaymentDto,
  CounterEntryPurchaseInvoiceDto,
  RecordPurchaseInvoicePaymentDto,
} from './dto/purchase-invoice-payment.dto.js';
import {
  FindPurchaseInvoicesQueryDto,
  PurchaseInvoiceCountQueryDto,
} from './dto/find-purchase-invoices-query.dto.js';
import { PermissionGuard } from '../permissions/permission.guard.js';

/** A repeated query parameter arrives as an array, whatever the declared type says: treated as not sent. */
function singleQueryValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

@UseGuards(PermissionGuard)
@UseInterceptors(VendorBankMaskInterceptor)
@Controller('purchase-invoices')
export class PurchaseInvoiceController {
  constructor(
    private readonly service: PurchaseInvoiceService,
    private readonly list: PurchaseInvoiceListService,
    private readonly documents: PurchaseInvoiceDocumentService,
  ) {}

  @Post()
  @ApiCreatedResponse({ type: PurchaseInvoiceResponseDto })
  create(@Body() createDto: CreatePurchaseInvoiceDto) {
    return this.service.create(createDto);
  }

  @Get('tax-policy')
  @ApiOperation({
    operationId: 'PurchaseInvoiceController_taxPolicy',
    summary:
      'VAT rates of the active site legal entity country for incoming bills (AUT-2883)',
  })
  @ApiOkResponse({ type: PurchaseTaxPolicyResponseDto })
  taxPolicy() {
    return this.service.getTaxPolicy();
  }

  @Get('duplicate-check')
  @ApiOperation({
    operationId: 'PurchaseInvoiceController_duplicateCheck',
    summary:
      'Existing bill of the vendor with the same or a similar vendor bill number',
  })
  @ApiQuery({ name: 'vendorId', required: true, schema: { type: 'string' } })
  @ApiQuery({
    name: 'vendorInvoiceNumber',
    required: true,
    schema: { type: 'string' },
  })
  @ApiQuery({ name: 'excludeId', required: false, schema: { type: 'string' } })
  @ApiQuery({
    name: 'invoiceDate',
    required: false,
    schema: { type: 'string' },
  })
  @ApiQuery({ name: 'amount', required: false, schema: { type: 'string' } })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['duplicate', 'similar'],
      properties: {
        duplicate: {
          nullable: true,
          type: 'object',
          required: ['id', 'vendorInvoiceNumber'],
          properties: {
            id: { type: 'string' },
            vendorInvoiceNumber: { type: 'string' },
          },
        },
        similar: {
          nullable: true,
          type: 'object',
          required: ['id', 'vendorInvoiceNumber', 'invoiceDate', 'totalAmount'],
          properties: {
            id: { type: 'string' },
            vendorInvoiceNumber: { type: 'string' },
            invoiceDate: { type: 'string' },
            totalAmount: { type: 'number' },
          },
        },
      },
    },
  })
  duplicateCheck(
    @Query('vendorId') vendorId: string,
    @Query('vendorInvoiceNumber') vendorInvoiceNumber: string,
    @Query('excludeId') excludeId?: string,
    @Query('invoiceDate') invoiceDate?: string,
    @Query('amount') amount?: string,
  ) {
    return this.service.checkDuplicate(
      singleQueryValue(vendorId) ?? '',
      singleQueryValue(vendorInvoiceNumber) ?? '',
      singleQueryValue(excludeId),
      singleQueryValue(invoiceDate),
      singleQueryValue(amount),
    );
  }

  @Get('posting-lock')
  @ApiOperation({
    operationId: 'PurchaseInvoiceController_postingLock',
    summary: 'Lock day that applies to the posting date of a supplier document',
  })
  @ApiQuery({ name: 'billId', required: false, schema: { type: 'string' } })
  @ApiQuery({
    name: 'legalEntityId',
    required: false,
    schema: { type: 'string' },
  })
  @ApiOkResponse({ type: PurchasePostingLockResponseDto })
  postingLock(
    @Query('billId') billId?: string,
    @Query('legalEntityId') legalEntityId?: string,
  ) {
    return this.service.postingLock(
      singleQueryValue(billId),
      singleQueryValue(legalEntityId),
    );
  }

  @Get('capped-count')
  @ApiOperation({
    operationId: 'PurchaseInvoiceController_cappedCount',
    summary: 'Bounded match count for the incoming bill list (ADR-0035)',
  })
  @ApiQuery({ name: 'vendorId', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'status', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'due', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'document', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'hold', required: false, schema: { type: 'string' } })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  cappedCount(
    @Query() query: PurchaseInvoiceCountQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.list.cappedListCount(
      {
        vendorId: query.vendorId,
        status: query.status,
        search: query.search,
        due: query.due,
        document: query.document,
        hold: query.hold,
      },
      scopeContext,
    );
  }

  @Get('summary')
  @ApiOperation({
    operationId: 'PurchaseInvoiceController_summary',
    summary:
      'Open, overdue, due-in-7-days and Skonto-in-7-days sums of posted incoming bills (AUT-1531)',
  })
  @ApiQuery({ name: 'vendorId', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiOkResponse({ type: PurchaseInvoiceSummaryResponseDto })
  summary(
    @Query('vendorId') vendorId?: string,
    @Query('search') search?: string,
  ) {
    return this.service.summary({ vendorId, search });
  }

  @Get()
  @ApiExtraModels(
    PurchaseInvoicePaginatedResponseDto,
    PurchaseInvoiceCursorPageResponseDto,
  )
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(PurchaseInvoicePaginatedResponseDto) },
        { $ref: getSchemaPath(PurchaseInvoiceCursorPageResponseDto) },
      ],
    },
  })
  @ApiQuery({ name: 'status', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'due', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'document', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'hold', required: false, schema: { type: 'string' } })
  @ApiQuery({
    name: 'search',
    required: false,
    description:
      'Contains match (case-insensitive) on bill number, internal number and vendor name.',
    schema: { type: 'string' },
  })
  @ApiListCursorModeQuery()
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Cursor mode only. Default 50, maximum 100.',
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiQuery({
    name: 'sortField',
    required: false,
    description:
      'Cursor mode only: `due_date` (default), `invoice_date`, `createdAt` or `vendor_invoice_number`.',
    schema: { type: 'string' },
  })
  @ApiQuery({
    name: 'sortDirection',
    required: false,
    schema: { type: 'string', enum: ['asc', 'desc'] },
  })
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  findAll(
    @Query() query: FindPurchaseInvoicesQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    if (query.pagination === 'cursor' || query.cursor) {
      return this.list.findAllWithCursor(
        {
          vendorId: query.vendorId,
          status: query.status,
          search: query.search,
          due: query.due,
          document: query.document,
          hold: query.hold,
          sortField: query.sortField,
          sortDirection: parsePurchaseInvoiceSortDirection(query.sortDirection),
          limit: query.limit,
          cursor: query.cursor,
        },
        scopeContext,
      );
    }
    const paging = resolvePurchaseInvoiceOffsetPaging(
      query.page,
      query.pageSize,
    );
    return this.service.findAll(
      query.vendorId,
      query.status,
      paging.page,
      paging.pageSize,
      query.sortBy ?? 'due_date',
      query.order === 'desc' ? 'desc' : 'asc',
      query.search,
      query.due,
      query.document,
      query.hold,
    );
  }

  @Get(':id')
  @ApiOkResponse({ type: PurchaseInvoiceResponseDto })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Patch(':id')
  @ApiOkResponse({ type: PurchaseInvoiceResponseDto })
  update(@Param('id') id: string, @Body() updateDto: UpdatePurchaseInvoiceDto) {
    return this.service.update(id, updateDto);
  }

  @Patch(':id/legal-entity')
  @ApiOkResponse({ type: PurchaseInvoiceResponseDto })
  assignLegalEntity(
    @Param('id') id: string,
    @Body() dto: AssignPurchaseInvoiceLegalEntityDto,
  ) {
    return this.service.assignLegalEntity(id, dto.legalEntityId);
  }

  @Post(':id/document')
  @HttpCode(200)
  @UseInterceptors(
    PurchaseInvoiceDocumentUploadInterceptor,
    FilesInterceptor('file', PURCHASE_DOCUMENT_MAX_PAGES, {
      limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'array',
          maxItems: PURCHASE_DOCUMENT_MAX_PAGES,
          items: { type: 'string', format: 'binary' },
          description:
            'One PDF, JPG, PNG or HEIC, or up to 10 photos in page order; 10 MB each. Several photos are stored as one PDF, HEIC as JPEG.',
        },
      },
    },
  })
  @ApiOperation({
    summary:
      'Attach the original supplier document (draft: replaceable; posted without one: once)',
  })
  @ApiOkResponse({ type: PurchaseInvoiceDocumentResponseDto })
  uploadDocument(
    @Param('id') id: string,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ) {
    return this.documents.upload(id, files ?? []);
  }

  @Get(':id/document')
  @ApiOperation({ summary: 'Open or download the original supplier document' })
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadDocument(@Param('id') id: string, @Res() res: Response) {
    const { stream, filename, contentType, contentLength } =
      await this.documents.download(id);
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

  @Patch(':id/post')
  @ApiBody({ type: PostPurchaseInvoiceDto, required: false })
  @ApiOkResponse({ type: PurchaseInvoiceResponseDto })
  post(@Param('id') id: string, @Body() dto: PostPurchaseInvoiceDto = {}) {
    return this.service.post(id, dto);
  }

  @Patch(':id/cancel')
  @ApiOkResponse({ type: PurchaseInvoiceResponseDto })
  cancel(@Param('id') id: string, @Body() dto: CancelPurchaseInvoiceDto) {
    return this.service.cancel(id, dto.reason);
  }

  @Post(':id/counter-entry')
  @ApiOperation({
    summary:
      'Create a posted counter-entry (Gegenbuchung) in an open fiscal period (AUT-2878)',
  })
  @ApiCreatedResponse({ type: PurchaseInvoiceResponseDto })
  counterEntry(
    @Param('id') id: string,
    @Body() dto: CounterEntryPurchaseInvoiceDto,
  ) {
    return this.service.createCounterEntry(id, dto);
  }

  @Post(':id/return-to-vendor')
  @ApiOperation({
    summary: 'Return a wrong draft bill to the supplier with a reason',
  })
  @ApiCreatedResponse({ type: PurchaseInvoiceResponseDto })
  returnToVendor(
    @Param('id') id: string,
    @Body() dto: ReturnPurchaseInvoiceDto,
  ) {
    return this.service.returnToVendor(id, dto.reason);
  }

  @Post(':id/copy-as-draft')
  @ApiCreatedResponse({ type: PurchaseInvoiceResponseDto })
  copyAsDraft(@Param('id') id: string) {
    return this.service.copyAsDraft(id);
  }

  @Patch(':id/pay')
  @ApiOkResponse({ type: PurchaseInvoiceResponseDto })
  pay(
    @Param('id') id: string,
    @Body() dto: RecordPurchaseInvoicePaymentDto = {},
  ) {
    return this.service.pay(id, dto);
  }

  @Patch(':id/payments/:paymentId/cancel')
  @ApiOkResponse({ type: PurchaseInvoiceResponseDto })
  cancelPayment(
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: CancelPurchaseInvoicePaymentDto,
  ) {
    return this.service.cancelPayment(
      id,
      paymentId,
      dto.reason,
      dto.cancelledOn,
    );
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }

  @Delete(':id/lines/:lineId')
  @ApiQuery({
    name: 'expectedRevision',
    required: false,
    schema: { type: 'integer', minimum: 0 },
  })
  removeLine(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Query('expectedRevision', new ParseIntPipe({ optional: true }))
    expectedRevision?: number,
  ) {
    return this.service.removeLine(id, lineId, expectedRevision);
  }
}
