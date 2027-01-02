import {
  Body,
  Controller,
  Delete,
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
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import * as Sentry from '@sentry/node';
import type { Readable } from 'node:stream';
import { PdfWorker } from '../common/pdf/index.js';
import {
  CustomerCreateIdempotencyService,
  IDEMPOTENCY_KEY_HEADER,
} from '../customer/customer-create-idempotency.service.js';
import { WorkshopPdfGenerationResponseDto } from '../workshop/dto/workshop-pdf-generation-response.dto.js';
import {
  CreateWarrantyClaimDto,
  ListWarrantyClaimsQueryDto,
  RefileWarrantyClaimDto,
  UpdateWarrantyClaimDto,
  WarrantyClaimListResponseDto,
  WarrantyClaimResponseDto,
} from './dto/warranty-claim.dto.js';
import { WarrantyClaimDecisionService } from './warranty-claim-decision.service.js';
import { WarrantyClaimPdfService } from './warranty-claim-pdf.service.js';
import { WarrantyClaimService } from './warranty-claim.service.js';

const CREATE_IDEMPOTENCY_SCOPE = 'warranty-claims.create';

interface WarrantyClaimPdfPayload {
  filename: string;
  contentType?: string | null;
  contentLength?: number | null;
  stream: Readable;
}

function handleWarrantyClaimPdfWorkerError(
  claimId: string,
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
    `Dropping non-retryable warranty claim PDF worker error (claimId=${claimId}): ${message}`,
  );
  Sentry.captureException(error, {
    level: 'warning',
    tags: { claimId, operation: 'pdf.worker' },
  });
}

function toPdfStreamableFile(pdf: WarrantyClaimPdfPayload): StreamableFile {
  const safeFilename = pdf.filename.replace(/["\r\n]+/g, '_');
  return new StreamableFile(pdf.stream, {
    type: pdf.contentType || 'application/pdf',
    disposition: `inline; filename="${safeFilename}"`,
    length: pdf.contentLength ?? undefined,
  });
}

function formatPdfRequestResponse(
  result: Awaited<ReturnType<WarrantyClaimPdfService['requestGeneration']>>,
) {
  if (result.mode === 'enqueued') {
    return {
      message: 'PDF generation enqueued',
      enqueued: true,
      taskId: result.taskId,
    };
  }
  return {
    message: 'PDF is ready',
    enqueued: false,
  };
}

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/orders/:orderId/warranty-claims')
export class WarrantyClaimController {
  private readonly logger = new Logger(WarrantyClaimController.name);

  constructor(
    private readonly claims: WarrantyClaimService,
    private readonly pdf: WarrantyClaimPdfService,
    private readonly createIdempotency: CustomerCreateIdempotencyService,
    private readonly decisions: WarrantyClaimDecisionService,
  ) {}

  @Get()
  @ApiOkResponse({ type: WarrantyClaimListResponseDto })
  list(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Query() query: ListWarrantyClaimsQueryDto,
  ) {
    return this.claims.list(orderId, query);
  }

  @Post()
  @ApiHeader({ name: IDEMPOTENCY_KEY_HEADER, required: false })
  @ApiCreatedResponse({ type: WarrantyClaimResponseDto })
  create(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Body() dto: CreateWarrantyClaimDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.createIdempotency.run(
      idempotencyKey,
      { orderId, dto },
      () => this.claims.create(orderId, dto),
      (claim) => claim.id,
      (claimId) => this.claims.get(orderId, claimId),
      CREATE_IDEMPOTENCY_SCOPE,
    );
  }

  @Get(':claimId')
  @ApiOkResponse({ type: WarrantyClaimResponseDto })
  get(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
  ) {
    return this.claims.get(orderId, claimId);
  }

  @Patch(':claimId')
  @ApiOkResponse({ type: WarrantyClaimResponseDto })
  update(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
    @Body() dto: UpdateWarrantyClaimDto,
  ) {
    return this.claims.update(orderId, claimId, dto);
  }

  @Post(':claimId/refile')
  @ApiCreatedResponse({ type: WarrantyClaimResponseDto })
  refile(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
    @Body() dto: RefileWarrantyClaimDto,
  ) {
    return this.decisions.refile(orderId, claimId, dto.type);
  }

  @Post(':claimId/revert-decision')
  @HttpCode(200)
  @ApiOkResponse({ type: WarrantyClaimResponseDto })
  revertDecision(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
  ) {
    return this.decisions.revertDecision(orderId, claimId);
  }

  @Delete(':claimId')
  @HttpCode(204)
  @ApiNoContentResponse()
  delete(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
  ): Promise<void> {
    return this.claims.delete(orderId, claimId);
  }

  @Post(':claimId/pdf')
  @ApiCreatedResponse({ type: WorkshopPdfGenerationResponseDto })
  async requestPdf(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
  ) {
    const targetBaseUrl = process.env.CLOUD_TASKS_TARGET_BASE_URL ?? '';
    const result = await this.pdf.requestGeneration(orderId, claimId, {
      targetBaseUrl,
    });
    return formatPdfRequestResponse(result);
  }

  @Post(':id/pdf/worker')
  @PdfWorker('warranty-claim')
  async generatePdfWorker(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('id', ResourceIdPipe) claimId: string,
  ) {
    try {
      await this.pdf.generateNow(orderId, claimId);
    } catch (error) {
      handleWarrantyClaimPdfWorkerError(claimId, error, this.logger);
    }
  }

  @Get(':claimId/pdf')
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    description: 'Printable Garantie/Kulanz claim summary',
    schema: { type: 'string', format: 'binary' },
  })
  async downloadPdf(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
  ) {
    const pdf = await this.pdf.getPdf(orderId, claimId);
    return toPdfStreamableFile(pdf);
  }
}
