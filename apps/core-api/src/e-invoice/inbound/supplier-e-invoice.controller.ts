import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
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
import {
  boundedMemoryStorage,
  SUPPLIER_E_INVOICE_MAX_BYTES,
  SUPPLIER_E_INVOICE_MAX_FILES,
} from './supplier-e-invoice-upload.js';
import {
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

/** Received supplier e-invoices (AUT-4301). There is no list route yet (AUT-4302). */
@ApiTags('e-invoicing')
@UseGuards(PermissionGuard)
@Controller('supplier-e-invoices')
export class SupplierEInvoiceController {
  constructor(private readonly service: SupplierEInvoiceService) {}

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

  @Get(':id')
  @ApiOkResponse({ type: SupplierEInvoiceReceiptDto })
  findOne(@Param('id', ResourceIdPipe) id: string) {
    return this.service.get(id);
  }

  @Post(':id/validate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Repeat a check that is still pending' })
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
