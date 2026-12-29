import { InvoiceTaxCaseService } from './tax-case/invoice-tax-case.service.js';
import {
  InvoiceTaxCaseViewDto,
  SetInvoiceTaxCaseDto,
} from './tax-case/dto/tax-case.dto.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpException,
  Logger,
  Param,
  Query,
  Patch,
  Post,
  StreamableFile,
  UseGuards,
  Put,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import * as Sentry from '@sentry/node';
import type { Readable } from 'node:stream';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PdfWorker, toInlinePdf } from '../common/pdf/index.js';
import { InvoicesService } from './invoices.service.js';
import { ConfirmRecallBillingDto } from './dto/confirm-recall-billing.dto.js';
import { CreateDraftInvoiceDto } from './dto/create-draft-invoice.dto.js';
import { UpdateInvoiceDiscountsDto } from './dto/update-invoice-discounts.dto.js';
import {
  CreateDraftInvoiceResponseDto,
  InvoiceResponseDto,
} from '../sales/dto/invoice-response.dto.js';
import { InvoicePreviewService } from './invoice-preview.service.js';
import { InvoicePreviewThrottlerGuard } from './invoice-preview.throttling.js';
import { InvoicePdfService } from './invoice-pdf.service.js';
import { InternalOrderCloseService } from './internal-order-close.service.js';
import { InternalOrderCloseDto } from './dto/internal-order-close.dto.js';
import {
  PayerAvailabilityDto,
  PayerAvailabilityQueryDto,
} from './dto/warranty-payer-options.dto.js';
import { OrderCostBearerSummaryService } from './order-cost-bearer-summary.service.js';
import { WarrantyPayerOptionsService } from './warranty-payer-options.service.js';
import { WarrantyPayerOptionsDto } from './dto/warranty-payer-options.dto.js';
import { OrderCostBearerSummaryDto } from './dto/order-cost-bearer-summary.dto.js';
import { DryRunRefused } from '../dry-run/dry-run.decorators.js';
import { IssueInvoiceDto } from './dto/issue-invoice.dto.js';
import { EInvoiceArchiveReader } from '../e-invoice/e-invoice-archive.reader.js';

interface InvoicePdfPayload {
  filename: string;
  contentType?: string | null;
  contentLength?: number | null;
  stream: Readable;
}

function handlePdfWorkerError(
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
    `Dropping non-retryable invoice PDF worker error (invoiceId=${id}): ${message}`,
  );
  Sentry.captureException(error, {
    level: 'warning',
    tags: { invoiceId: id, operation: 'pdf.worker' },
  });
}

function toPdfStreamableFile(pdf: InvoicePdfPayload): StreamableFile {
  const safeFilename = pdf.filename.replace(/["\r\n]+/g, '_');
  return new StreamableFile(pdf.stream, {
    type: pdf.contentType || 'application/pdf',
    disposition: `inline; filename="${safeFilename}"`,
    length: pdf.contentLength ?? undefined,
  });
}

@Controller('invoices')
@UseGuards(PermissionGuard)
export class InvoicesController {
  private readonly logger = new Logger(InvoicesController.name);

  constructor(
    private readonly invoicesService: InvoicesService,
    private readonly invoicePdfService: InvoicePdfService,
    private readonly invoicePreviewService: InvoicePreviewService,
    private readonly costBearerSummaryService: OrderCostBearerSummaryService,
    private readonly payerOptionsService: WarrantyPayerOptionsService,
    private readonly eInvoiceArchive: EInvoiceArchiveReader,
    private readonly taxCases: InvoiceTaxCaseService,
    private readonly internalCloseService: InternalOrderCloseService,
  ) {}

  @Get('workshop-orders/:orderId/cost-bearers')
  @ApiOkResponse({ type: OrderCostBearerSummaryDto })
  getOrderCostBearers(@Param('orderId', ResourceIdPipe) orderId: string) {
    return this.costBearerSummaryService.getSummary(orderId);
  }

  @Get('workshop-orders/:orderId/payer-options')
  @ApiOkResponse({ type: WarrantyPayerOptionsDto })
  getWarrantyPayerOptions(@Param('orderId', ResourceIdPipe) orderId: string) {
    return this.payerOptionsService.getOptions(orderId);
  }

  @Get('payer-availability')
  @ApiOkResponse({ type: PayerAvailabilityDto })
  getPayerAvailability(@Query() query: PayerAvailabilityQueryDto) {
    return this.payerOptionsService.getAvailability(
      query.cost_bearer,
      query.vehicle_id,
    );
  }

  @Post('workshop-orders/:orderId/close-internal')
  @ApiCreatedResponse({ type: InternalOrderCloseDto })
  closeInternalOrder(@Param('orderId', ResourceIdPipe) orderId: string) {
    return this.internalCloseService.close(orderId);
  }

  @Post('drafts')
  @ApiCreatedResponse({ type: CreateDraftInvoiceResponseDto })
  createDraft(@Body() dto: CreateDraftInvoiceDto) {
    return this.invoicesService.createDraftInvoice(
      dto.workshopOrderId,
      dto.estimateOverrideReason,
      dto.recallBillingConfirmed,
    );
  }

  @Patch(':id/discounts')
  @ApiOkResponse({ type: InvoiceResponseDto })
  updateDiscounts(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateInvoiceDiscountsDto,
  ) {
    return this.invoicesService.updateDiscounts(id, dto);
  }

  @Get(':id/tax-case')
  @ApiOkResponse({ type: InvoiceTaxCaseViewDto })
  getTaxCase(@Param('id', ResourceIdPipe) id: string) {
    return this.taxCases.get(id);
  }

  @Put(':id/tax-case')
  @ApiOkResponse({ type: InvoiceTaxCaseViewDto })
  setTaxCase(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SetInvoiceTaxCaseDto,
  ) {
    return this.taxCases.set(id, dto);
  }

  @Patch(':id/regenerate')
  @ApiOkResponse({ type: InvoiceResponseDto })
  regenerate(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto?: ConfirmRecallBillingDto,
  ) {
    return this.invoicesService.regenerateDraft(
      id,
      dto?.recallBillingConfirmed,
    );
  }

  @Delete(':id')
  @ApiOkResponse({ schema: { type: 'object' } })
  discard(@Param('id', ResourceIdPipe) id: string) {
    return this.invoicesService.discardDraft(id);
  }

  @Patch(':id/issue')
  @DryRunRefused(
    'Invoice finalization consumes numbering sequences and creates irreversible legal tax records',
  )
  @ApiOkResponse({ type: InvoiceResponseDto })
  issue(
    @Param('id', ResourceIdPipe) id: string,
    @Body() body?: IssueInvoiceDto,
  ) {
    return body
      ? this.invoicesService.issueInvoice(id, body)
      : this.invoicesService.issueInvoice(id);
  }

  @Post(':id/pdf')
  @ApiCreatedResponse({
    schema: { type: 'object' },
  })
  generatePdf(@Param('id', ResourceIdPipe) id: string) {
    const targetBaseUrl = process.env.CLOUD_TASKS_TARGET_BASE_URL ?? '';
    return this.invoicePdfService.requestGeneration(id, { targetBaseUrl });
  }

  @Post(':id/pdf/worker')
  @PdfWorker('invoice')
  async generatePdfWorker(@Param('id', ResourceIdPipe) id: string) {
    try {
      await this.invoicePdfService.generateNow(id);
    } catch (error) {
      handlePdfWorkerError(id, error, this.logger);
    }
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
    // AUT-4300: the legal PDF of a structured document is its verified archive generation.
    const pdf =
      (await this.eInvoiceArchive.legalPdf({ invoiceId: id })) ??
      (await this.invoicePdfService.getPdf(id));
    return toPdfStreamableFile(pdf);
  }

  /** Customer document as PDF. A draft is watermarked; nothing is stored and no number is used. */
  @Get(':id/preview')
  @UseGuards(InvoicePreviewThrottlerGuard)
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async getPreview(@Param('id', ResourceIdPipe) id: string) {
    return toInlinePdf(await this.invoicePreviewService.getPreview(id));
  }
}
