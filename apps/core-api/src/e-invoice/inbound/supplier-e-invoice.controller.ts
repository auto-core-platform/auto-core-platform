import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import type { EInvoiceFile } from '../e-invoice-archive.reader.js';
import { SupplierEInvoiceAttachService } from './supplier-e-invoice-attach.service.js';
import { SupplierEInvoiceComparisonService } from './supplier-e-invoice-comparison.service.js';
import { SupplierEInvoiceDraftService } from './supplier-e-invoice-draft.service.js';
import { SupplierEInvoiceListService } from './supplier-e-invoice-list.service.js';
import {
  boundedMemoryStorage,
  SUPPLIER_E_INVOICE_MAX_BYTES,
  SUPPLIER_E_INVOICE_MAX_FILES,
} from './supplier-e-invoice-upload.js';
import {
  AttachSupplierEInvoiceDto,
  CreateSupplierEInvoiceDraftDto,
  SupplierEInvoiceBillRefDto,
  SupplierEInvoiceComparisonDto,
  SupplierEInvoiceDetailQueryDto,
  SupplierEInvoiceListDto,
  SupplierEInvoiceListQueryDto,
  SupplierEInvoiceReceiptDto,
  SupplierEInvoiceUploadResponseDto,
  UploadSupplierEInvoicesDto,
} from './supplier-e-invoice.dto.js';
import { SupplierEInvoiceService } from './supplier-e-invoice.service.js';

const BINARY = { schema: { type: 'string', format: 'binary' } } as const;

const toAttachment = ({ filename, contentType, body }: EInvoiceFile) =>
  new StreamableFile(body, {
    type: contentType,
    disposition: `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    length: body.length,
  });

/** Received supplier e-invoices (AUT-4301) and the purchase bills made from them (AUT-4302). */
@ApiTags('e-invoicing')
@UseGuards(PermissionGuard)
@Controller('supplier-e-invoices')
export class SupplierEInvoiceController {
  constructor(
    private readonly service: SupplierEInvoiceService,
    private readonly lists: SupplierEInvoiceListService,
    private readonly drafts: SupplierEInvoiceDraftService,
    private readonly attachments: SupplierEInvoiceAttachService,
    private readonly comparisons: SupplierEInvoiceComparisonService,
  ) {}

  @Post()
  @UseInterceptors(
    FilesInterceptor('files', SUPPLIER_E_INVOICE_MAX_FILES, {
      storage: boundedMemoryStorage(SUPPLIER_E_INVOICE_MAX_BYTES),
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['legalEntityId', 'files'],
      properties: {
        legalEntityId: { type: 'string', description: 'Receiving company.' },
        files: {
          type: 'array',
          minItems: 1,
          maxItems: SUPPLIER_E_INVOICE_MAX_FILES,
          items: { type: 'string', format: 'binary' },
          description: 'PDF or XML files, 10 MB each.',
        },
      },
    },
  })
  @ApiOperation({ summary: 'Receive and check supplier e-invoices' })
  @ApiCreatedResponse({ type: SupplierEInvoiceUploadResponseDto })
  upload(
    @Body() dto: UploadSupplierEInvoicesDto,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ) {
    return this.service.receive(dto.legalEntityId, files ?? []);
  }

  @Get()
  @ApiOperation({
    summary: 'Received e-invoices without an active purchase bill',
  })
  @ApiOkResponse({ type: SupplierEInvoiceListDto })
  findAll(@Query() query: SupplierEInvoiceListQueryDto) {
    return this.lists.list(query);
  }

  @Get(':id')
  @ApiOkResponse({ type: SupplierEInvoiceReceiptDto })
  findOne(
    @Param('id', ResourceIdPipe) id: string,
    @Query() { vendorId }: SupplierEInvoiceDetailQueryDto,
  ) {
    return this.service.get(id, vendorId);
  }

  @Get(':id/comparison')
  @ApiOperation({ summary: 'Compare the file with the orders of its bill' })
  @ApiOkResponse({ type: SupplierEInvoiceComparisonDto })
  getComparison(@Param('id', ResourceIdPipe) id: string) {
    return this.comparisons.compare(id);
  }

  @Post(':id/draft')
  @ApiOperation({ summary: 'Create a draft purchase bill from the e-invoice' })
  @ApiCreatedResponse({ type: SupplierEInvoiceBillRefDto })
  createDraft(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CreateSupplierEInvoiceDraftDto,
  ) {
    return this.drafts.create(id, dto.vendorId, dto.confirm ?? []);
  }

  @Post(':id/attach')
  @HttpCode(200)
  @ApiOperation({ summary: 'Link the e-invoice to an existing purchase bill' })
  @ApiOkResponse({ type: SupplierEInvoiceBillRefDto })
  attach(
    @Param('id', ResourceIdPipe) id: string,
    @Body() { purchaseInvoiceId, vendorId, confirm }: AttachSupplierEInvoiceDto,
  ) {
    return this.attachments.attach(id, {
      purchaseInvoiceId,
      vendorId,
      confirm: confirm ?? [],
    });
  }

  @Post(':id/validate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Repeat a check that has no usable result yet' })
  @ApiOkResponse({ type: SupplierEInvoiceReceiptDto })
  validate(@Param('id', ResourceIdPipe) id: string) {
    return this.service.revalidate(id);
  }

  @Get(':id/original')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiProduces('application/pdf', 'application/xml')
  @ApiOkResponse(BINARY)
  async getOriginal(@Param('id', ResourceIdPipe) id: string) {
    return toAttachment(await this.service.downloadOriginal(id));
  }

  @Get(':id/xml')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiProduces('application/xml')
  @ApiOkResponse(BINARY)
  async getXml(@Param('id', ResourceIdPipe) id: string) {
    return toAttachment(await this.service.downloadXml(id));
  }
}
