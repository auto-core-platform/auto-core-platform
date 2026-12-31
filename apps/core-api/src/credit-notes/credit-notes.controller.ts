import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiCreatedResponse,
  ApiExtraModels,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Readable } from 'node:stream';
import * as Sentry from '@sentry/node';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import {
  PaginatedResponseDto,
  PaginationMetaDto,
} from '../common/dto/paginated-response.dto.js';
import { PdfWorker } from '../common/pdf/index.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { CreditNotePdfService } from './credit-note-pdf.service.js';
import { CreditNoteListService } from './credit-note-list.service.js';
import { assertCreditNoteReadRole } from './credit-note-read-access.js';
import { CreditNoteRequestsService } from './credit-note-requests.service.js';
import { CreditNotesService } from './credit-notes.service.js';
import {
  CreateCreditNoteDto,
  CreditDiscountDistributionResponseDto,
  CreditNoteCappedCountQueryDto,
  CreditNoteCursorPageResponseDto,
  CreditNoteListQueryDto,
  CreditNoteResponseDto,
  CreditNoteStockReturnsResponseDto,
  DistributeCreditDiscountDto,
  FinalizeCreditNoteDto,
  InvoiceCreditContextResponseDto,
  UpdateCreditNoteDto,
  VoidCreditNoteDto,
} from './dto/credit-note.dto.js';
import { DryRunRefused } from '../dry-run/dry-run.decorators.js';
import { EInvoiceArchiveReader } from '../e-invoice/e-invoice-archive.reader.js';

interface CreditNotePdfPayload {
  filename: string;
  contentType?: string | null;
  contentLength?: number | null;
  stream: Readable;
}

function handleCreditNotePdfWorkerError(
  id: string,
  error: unknown,
  logger: Logger,
): void {
  const isNonRetryable =
    error instanceof HttpException && error.getStatus() < 500;
  if (!isNonRetryable) {
    throw error;
  }

  const message = error instanceof Error ? error.message : String(error);
  logger.warn(
    `Dropping non-retryable credit note PDF worker error (creditNoteId=${id}): ${message}`,
  );
  Sentry.captureException(error, {
    level: 'warning',
    tags: { creditNoteId: id, operation: 'pdf.worker' },
  });
}

function toPdfStreamableFile(pdf: CreditNotePdfPayload): StreamableFile {
  const safeFilename = pdf.filename.replace(/["\r\n]+/g, '_');
  return new StreamableFile(pdf.stream, {
    type: pdf.contentType || 'application/pdf',
    disposition: `inline; filename="${safeFilename}"`,
    length: pdf.contentLength ?? undefined,
  });
}

@UseGuards(PermissionGuard)
@Controller('credit-notes')
export class CreditNotesController {
  private readonly logger = new Logger(CreditNotesController.name);

  constructor(
    private readonly creditNotesService: CreditNotesService,
    private readonly creditNotePdfService: CreditNotePdfService,
    private readonly creditNoteList: CreditNoteListService,
    private readonly eInvoiceArchive: EInvoiceArchiveReader,
    private readonly tenantContext: TenantContextService,
  ) {}

  @Get('capped-count')
  @ApiOperation({
    operationId: 'CreditNotesController_cappedCount',
    summary: 'Bounded match count for the credit note list (ADR-0035)',
  })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  cappedCount(
    @Query() query: CreditNoteCappedCountQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.creditNoteList.cappedListCount(query, scopeContext);
  }

  @Get()
  @ApiOperation({
    summary:
      'List credit notes. Offset page by default; `pagination=cursor` returns a keyset page (ADR-0035).',
  })
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  @ApiExtraModels(
    PaginatedResponseDto,
    PaginationMetaDto,
    CreditNoteResponseDto,
    CreditNoteCursorPageResponseDto,
  )
  @ApiOkResponse({
    schema: {
      oneOf: [
        {
          allOf: [
            { $ref: getSchemaPath(PaginatedResponseDto) },
            {
              properties: {
                data: {
                  type: 'array',
                  items: { $ref: getSchemaPath(CreditNoteResponseDto) },
                },
              },
            },
          ],
        },
        { $ref: getSchemaPath(CreditNoteCursorPageResponseDto) },
      ],
    },
  })
  list(
    @Query() query: CreditNoteListQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    if (query.pagination === 'cursor') {
      return this.creditNoteList.findAllWithCursor(query, scopeContext);
    }
    return this.creditNotesService.list(query);
  }

  @Get(':id/pdf')
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    schema: {
      type: 'string',
      format: 'binary',
    },
  })
  async getPdf(@Param('id', ResourceIdPipe) id: string) {
    assertCreditNoteReadRole(this.tenantContext);
    // AUT-4300: the legal PDF of a structured document is its verified archive generation.
    const pdf =
      (await this.eInvoiceArchive.legalPdf({ creditNoteId: id })) ??
      (await this.creditNotePdfService.getPdf(id));
    return toPdfStreamableFile(pdf);
  }

  @Get(':id/stock-returns')
  @ApiOkResponse({ type: CreditNoteStockReturnsResponseDto })
  getStockReturns(@Param('id', ResourceIdPipe) id: string) {
    return this.creditNotesService.getStockReturns(id);
  }

  @Get(':id')
  @ApiOkResponse({ type: CreditNoteResponseDto })
  findOne(@Param('id') id: string) {
    return this.creditNotesService.findOne(id);
  }

  @Patch(':id')
  @ApiOkResponse({ type: CreditNoteResponseDto })
  updateDraft(@Param('id') id: string, @Body() dto: UpdateCreditNoteDto) {
    return this.creditNotesService.updateDraft(id, dto);
  }

  @Post(':id/finalize')
  @DryRunRefused(
    'Credit note finalization consumes numbering sequences and creates irreversible legal tax records',
  )
  @ApiCreatedResponse({ type: CreditNoteResponseDto })
  finalize(@Param('id') id: string, @Body() dto: FinalizeCreditNoteDto) {
    return this.creditNotesService.finalize(id, dto);
  }

  @Post(':id/void')
  @ApiOkResponse({ type: CreditNoteResponseDto })
  void(@Param('id') id: string, @Body() dto: VoidCreditNoteDto) {
    return this.creditNotesService.void(id, dto);
  }

  @Post(':id/pdf')
  @ApiCreatedResponse({
    schema: { type: 'object' },
  })
  generatePdf(@Param('id', ResourceIdPipe) id: string) {
    const targetBaseUrl = process.env.CLOUD_TASKS_TARGET_BASE_URL ?? '';
    return this.creditNotePdfService.requestGeneration(id, { targetBaseUrl });
  }

  @Post(':id/pdf/worker')
  @PdfWorker('credit-note')
  async generatePdfWorker(@Param('id', ResourceIdPipe) id: string) {
    try {
      await this.creditNotePdfService.generateNow(id);
    } catch (error) {
      handleCreditNotePdfWorkerError(id, error, this.logger);
    }
  }
}

@UseGuards(PermissionGuard)
@Controller('invoices')
export class InvoiceCreditNotesController {
  constructor(
    private readonly creditNotesService: CreditNotesService,
    private readonly creditNoteRequests: CreditNoteRequestsService,
  ) {}

  @Get(':id/credit-notes')
  @ApiOkResponse({ type: InvoiceCreditContextResponseDto })
  async listForInvoice(@Param('id') invoiceId: string) {
    // The service call is the read gate (role and site) for the requests too.
    const context = await this.creditNotesService.listForInvoice(invoiceId);
    return {
      ...context,
      requests: await this.creditNoteRequests.listForInvoice(invoiceId),
    };
  }

  @Post(':id/credit-notes/distribution')
  @HttpCode(200)
  @ApiOkResponse({ type: CreditDiscountDistributionResponseDto })
  distribute(
    @Param('id') invoiceId: string,
    @Body() dto: DistributeCreditDiscountDto,
  ) {
    return this.creditNotesService.distributeDiscount(invoiceId, dto);
  }

  @Post(':id/credit-notes')
  @ApiCreatedResponse({ type: CreditNoteResponseDto })
  createFromInvoice(
    @Param('id') invoiceId: string,
    @Body() dto: CreateCreditNoteDto,
  ) {
    return this.creditNotesService.createFromInvoice(invoiceId, dto);
  }
}
