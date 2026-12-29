import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { resolveListLimit } from '../common/list-cursor/index.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import { PdfWorker } from '../common/pdf/index.js';
import { CustomerBlockOverrideDto } from '../common/dto/customer-block-override.dto.js';
import {
  WorkshopEstimateListResponseDto,
  WorkshopEstimateResponseDto,
  WorkshopEstimateVersionDetailDto,
} from './dto/workshop-estimate-response.dto.js';
import {
  ListWorkshopEstimatesQueryDto,
  WorkshopEstimatesCappedCountQueryDto,
  WORKSHOP_ESTIMATE_LIST_DEFAULT_PAGE_SIZE,
  WORKSHOP_ESTIMATE_LIST_MAX_PAGE_SIZE,
} from './dto/list-workshop-estimates-query.dto.js';
import { toInlinePdf } from '../common/pdf/index.js';
import { RevokeWorkshopEstimateDecisionDto } from './dto/revoke-workshop-estimate-decision.dto.js';
import { WorkshopEstimateRevocationService } from './workshop-estimate-revocation.service.js';
import { WorkshopEstimatePreviewThrottlerGuard } from './workshop-estimate-preview.throttling.js';
import { WorkshopEstimateListPageResponseDto } from './dto/workshop-estimate-list-page.dto.js';
import { toEstimateListRowDto } from './workshop-estimate-list-page.mapper.js';
import { EstimateNoCallsResponseDto } from './dto/estimate-no-calls.dto.js';
import { WorkshopEstimateFollowUpCallService } from './workshop-estimate-follow-up-call.service.js';
import { FollowUpService } from '../follow-up/follow-up.service.js';
import {
  FollowUpEntryResponseDto,
  FollowUpHistoryResponseDto,
  RecordEstimateFollowUpDto,
} from '../follow-up/follow-up.dto.js';
import { resolveWorkshopEstimateCursorLimit } from './workshop-estimate-list-cursor.js';
import { WorkshopEstimateListService } from './workshop-estimate-list.service.js';
import { WorkshopEstimateSiteVersionListService } from './workshop-estimate-site-version-list.service.js';
import { WorkshopOrderCommunicationsResponseDto } from './dto/workshop-order-communications.dto.js';
import {
  RecordWorkshopEstimateDecisionDto,
  WorkshopEstimateSelectionDto,
  WorkshopEstimateSelectionQuoteDto,
} from './dto/record-workshop-estimate-decision.dto.js';
import {
  RecordWorkshopOverrunNoticeDto,
  WorkshopOverrunNoticeDto,
} from './dto/record-workshop-overrun-notice.dto.js';
import {
  ResolveWorkshopExtraWorkDto,
  WorkshopExtraWorkIssuedDto,
  WorkshopExtraWorkResolutionDto,
} from './dto/resolve-workshop-extra-work.dto.js';
import { WorkshopExtraWorkResolutionService } from './workshop-extra-work-resolution.service.js';
import {
  SendWorkshopEstimateVersionDto,
  WorkshopPdfGenerationResponseDto,
} from './dto/index.js';
import { WorkshopEstimatePdfService } from './workshop-estimate-pdf.service.js';
import { WorkshopEstimateQuoteService } from './workshop-estimate-quote.service.js';
import {
  CreateWorkshopEstimateQuoteDto,
  WorkshopEstimateQuoteResponseDto,
  WorkshopEstimateQuoteTargetQueryDto,
  WorkshopEstimateQuoteTargetResponseDto,
} from './dto/create-workshop-estimate-quote.dto.js';
import { WorkshopEstimateService } from './workshop-estimate.service.js';
import { WorkshopEstimateCopyService } from './workshop-estimate-copy.service.js';
import { WorkshopEstimateDiscardService } from './workshop-estimate-discard.service.js';
import {
  CopyWorkshopEstimateDto,
  CopyWorkshopEstimateResponseDto,
  DiscardWorkshopEstimateDto,
  DiscardWorkshopEstimateResponseDto,
  WorkshopEstimateDiscardPreviewDto,
} from './dto/workshop-estimate-discard-copy.dto.js';
import { WorkshopEstimateSignatureService } from './workshop-estimate-signature.service.js';
import { WorkshopEstimateSignatureOptionsService } from './workshop-estimate-signature-options.service.js';
import { EstimateSignatureOptionsDto } from './dto/estimate-signature-options.dto.js';
import { EstimateSignatureInputDto } from './dto/estimate-signature-request.dto.js';
import { SignatureRequestResponseDto } from '../signature/signature-request.dto.js';
import { WorkshopEstimateApprovalService } from './workshop-estimate-approval.service.js';
import { WorkshopOverrunNoticeService } from './workshop-overrun-notice.service.js';
import { WorkshopMechanicFindingService } from './workshop-mechanic-finding.service.js';
import { WorkshopMechanicFindingListResponseDto } from './dto/workshop-mechanic-finding.dto.js';
import { PermissionGuard } from '../permissions/permission.guard.js';

async function servePdfDownload(
  estimates: WorkshopEstimateService,
  versionId: string,
  res: Response,
) {
  const { stream, filename, contentType, contentLength } =
    await estimates.getVersionPdf(versionId);
  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  res.set({
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename="${safeFilename}"`,
  });
  if (contentLength != null) {
    res.set('Content-Length', contentLength.toString());
  }
  await pipeline(stream, res);
}

@ApiTags('Workshop')
@Controller('workshop')
@UseGuards(PermissionGuard)
export class WorkshopEstimateController {
  constructor(
    private readonly estimates: WorkshopEstimateService,
    private readonly quotes: WorkshopEstimateQuoteService,
    private readonly pdfService: WorkshopEstimatePdfService,
    private readonly approvals: WorkshopEstimateApprovalService,
    private readonly revocations: WorkshopEstimateRevocationService,
    private readonly overrunNotices: WorkshopOverrunNoticeService,
    private readonly mechanicFindings: WorkshopMechanicFindingService,
    private readonly siteVersionList: WorkshopEstimateSiteVersionListService,
    private readonly estimateList: WorkshopEstimateListService,
    private readonly followUps: FollowUpService,
    private readonly followUpCalls: WorkshopEstimateFollowUpCallService,
    private readonly signatures: WorkshopEstimateSignatureService,
    private readonly signatureOptions: WorkshopEstimateSignatureOptionsService,
    private readonly extraWork: WorkshopExtraWorkResolutionService,
    private readonly discards: WorkshopEstimateDiscardService,
    private readonly copies: WorkshopEstimateCopyService,
  ) {}

  /** AUT-3893: whether the empty order of a draft can be cancelled together with it. */
  @Get('estimates/:versionId/discard')
  @ApiOkResponse({ type: WorkshopEstimateDiscardPreviewDto })
  discardPreview(@Param('versionId', ResourceIdPipe) versionId: string) {
    return this.discards.preview(versionId);
  }

  @Post('estimates/:versionId/discard')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: DiscardWorkshopEstimateResponseDto })
  discard(
    @Param('versionId', ResourceIdPipe) versionId: string,
    @Body() body?: DiscardWorkshopEstimateDto,
  ) {
    return this.discards.discard(versionId, body);
  }

  @Post('estimates/:versionId/copy')
  @ApiCreatedResponse({ type: CopyWorkshopEstimateResponseDto })
  copy(
    @Param('versionId', ResourceIdPipe) versionId: string,
    @Body() body: CopyWorkshopEstimateDto,
  ) {
    return this.copies.copy(versionId, body);
  }

  @Get('orders/:id/mechanic-findings')
  @ApiOkResponse({ type: WorkshopMechanicFindingListResponseDto })
  listMechanicFindings(@Param('id') id: string) {
    return this.mechanicFindings.listForOrder(id);
  }

  /** AUT-1918: customer and vehicle in, order and estimate out; no intake values needed. */
  @Post('estimates')
  @ApiCreatedResponse({ type: WorkshopEstimateQuoteResponseDto })
  createQuote(@Body() body: CreateWorkshopEstimateQuoteDto) {
    return this.quotes.create(body);
  }

  /** AUT-2843: declared before `estimates/:versionId`. */
  @Get('estimates/quote-target')
  @ApiOkResponse({ type: WorkshopEstimateQuoteTargetResponseDto })
  quoteTarget(@Query() query: WorkshopEstimateQuoteTargetQueryDto) {
    return this.quotes.target(query);
  }

  @Post('orders/:id/estimates')
  @ApiCreatedResponse({ type: WorkshopEstimateResponseDto })
  create(@Param('id') id: string, @Body() body?: CustomerBlockOverrideDto) {
    return this.estimates.createForOrder(id, body);
  }

  @Get('orders/:id/estimates')
  @ApiOkResponse({ type: WorkshopEstimateListResponseDto })
  list(@Param('id') id: string) {
    return this.estimates.listForOrder(id);
  }

  @Get('orders/:id/communications')
  @ApiOkResponse({ type: WorkshopOrderCommunicationsResponseDto })
  communications(@Param('id') id: string) {
    return this.estimates.listCommunicationsForOrder(id);
  }

  @Post('orders/:id/estimates/revisions')
  @ApiCreatedResponse({ type: WorkshopEstimateVersionDetailDto })
  revise(@Param('id') id: string) {
    return this.estimates.createRevision(id);
  }

  @Get('estimates/capped-count')
  @ApiOperation({
    operationId: 'WorkshopEstimateController_cappedCount',
    summary: 'Bounded match count for the workshop estimates list (ADR-0035)',
  })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  cappedCount(
    @Query() query: WorkshopEstimatesCappedCountQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.estimateList.cappedListCount(query, scopeContext);
  }

  /**
   * Estimate versions of the active site, newest sent first. `pagination=cursor` uses ADR-0035 keyset
   * paging behind Scope Context (ADR-0038); omitting it keeps the legacy Load more contract (AUT-795).
   */
  @Get('estimates')
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  @ApiOkResponse({ type: WorkshopEstimateListPageResponseDto })
  async listPage(
    @Query() query: ListWorkshopEstimatesQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    if (query.pagination === 'cursor') {
      return this.estimateList.listWithCursor(query, scopeContext);
    }
    const limit =
      query.limit === undefined
        ? undefined
        : resolveWorkshopEstimateCursorLimit(query.limit);
    const pageSize =
      query.pageSize === undefined
        ? (limit ?? WORKSHOP_ESTIMATE_LIST_DEFAULT_PAGE_SIZE)
        : resolveListLimit(
            query.pageSize,
            WORKSHOP_ESTIMATE_LIST_DEFAULT_PAGE_SIZE,
            WORKSHOP_ESTIMATE_LIST_MAX_PAGE_SIZE,
          );
    const { rows, nextCursor, deviations } =
      await this.siteVersionList.listPageWithDeviations({
        customerId: query.customerId,
        orderId: query.orderId,
        status: query.status,
        sentFrom: query.sentFrom,
        sentTo: query.sentTo,
        deviating: query.deviating,
        excludeSuperseded: true,
        pageSize,
        cursor: query.cursor,
      });
    return {
      data: await this.estimateList.withContact(
        rows.map((row) => toEstimateListRowDto(row, deviations.get(row.id))),
      ),
      meta: { page_size: pageSize, next_cursor: nextCursor },
    };
  }

  @Get('estimates/:versionId')
  @ApiOkResponse({ type: WorkshopEstimateVersionDetailDto })
  getVersion(@Param('versionId') versionId: string) {
    return this.estimates.getVersion(versionId);
  }

  /** Follow-up history of a sent estimate version (who, when, result, note), newest first (AUT-1929). */
  @Get('estimates/:versionId/follow-ups')
  @ApiOkResponse({ type: FollowUpHistoryResponseDto })
  followUpHistory(@Param('versionId', ResourceIdPipe) versionId: string) {
    return this.followUps.historyForEstimateVersion(versionId);
  }

  @Post('estimates/:versionId/follow-ups')
  @ApiCreatedResponse({ type: FollowUpEntryResponseDto })
  async recordFollowUp(
    @Param('versionId', ResourceIdPipe) versionId: string,
    @Body() body: RecordEstimateFollowUpDto,
  ) {
    await this.followUpCalls.assertCallAllowed(versionId);
    return this.followUps.recordForEstimateVersion(versionId, body);
  }

  /** "Kunde will keine Anrufe" (AUT-2539): blocks the phone contact at once, with date and member in the audit. */
  @Post('estimates/:versionId/no-calls')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: EstimateNoCallsResponseDto })
  blockCalls(@Param('versionId', ResourceIdPipe) versionId: string) {
    return this.followUpCalls.blockCustomerCalls(versionId);
  }

  @Post('estimates/:versionId/send')
  @HttpCode(HttpStatus.OK)
  @ApiBody({ type: SendWorkshopEstimateVersionDto, required: false })
  @ApiOkResponse({ type: WorkshopEstimateVersionDetailDto })
  send(
    @Param('versionId', ResourceIdPipe) versionId: string,
    @Body() body?: SendWorkshopEstimateVersionDto,
  ) {
    return this.estimates.sendVersion(versionId, {
      notifyCustomerByEmail: body?.notifyCustomerByEmail === true,
      signature: body?.signature,
      expectedTotalGross: body?.expectedTotalGross,
      intakeChannel: body?.intakeChannel,
    });
  }

  /** Signature request for an already sent version, e.g. sent at the counter and signed later (ADR-0049 §8.1). */
  @Post('estimates/:versionId/signature-requests')
  @ApiCreatedResponse({ type: SignatureRequestResponseDto })
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  createSignatureRequest(
    @Param('versionId', ResourceIdPipe) versionId: string,
    @Body() body: EstimateSignatureInputDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.signatures.createForSentVersion(
      versionId,
      body,
      idempotencyKey,
    );
  }

  /** Tablets, default tablet and customer email for the autosign send choices of a version (AUT-2735). */
  @Get('estimates/:versionId/signature-options')
  @ApiOkResponse({ type: EstimateSignatureOptionsDto })
  getSignatureOptions(@Param('versionId', ResourceIdPipe) versionId: string) {
    return this.signatureOptions.options(versionId);
  }

  /** The signature requests of a version, newest first. */
  @Get('estimates/:versionId/signature-requests')
  @ApiOkResponse({ type: SignatureRequestResponseDto, isArray: true })
  listSignatureRequests(@Param('versionId', ResourceIdPipe) versionId: string) {
    return this.signatures.list(versionId);
  }

  /** The amounts of a task selection on a sent version (AUT-3886). Read-only. */
  @Post('estimates/:versionId/selection-quote')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: WorkshopEstimateSelectionQuoteDto })
  quoteSelection(
    @Param('versionId', ResourceIdPipe) versionId: string,
    @Body() body: WorkshopEstimateSelectionDto,
  ) {
    return this.approvals.quoteSelection(versionId, body.declined_task_keys);
  }

  /** Advisor-recorded decision on a sent version (AUT-355). TECH and other roles are refused. */
  @Post('estimates/:versionId/approve-advisor')
  @ApiCreatedResponse({ type: WorkshopEstimateVersionDetailDto })
  recordAdvisorDecision(
    @Param('versionId', ResourceIdPipe) versionId: string,
    @Body() body: RecordWorkshopEstimateDecisionDto,
  ) {
    return this.approvals.recordAdvisorDecision(versionId, body);
  }

  /** AUT-3892: withdraw the decision of a version; it waits for an answer again. */
  @Post('estimates/:versionId/revoke-decision')
  @ApiCreatedResponse({ type: WorkshopEstimateVersionDetailDto })
  revokeDecision(
    @Param('versionId', ResourceIdPipe) versionId: string,
    @Body() body: RevokeWorkshopEstimateDecisionDto,
  ) {
    return this.revocations.revoke(versionId, body);
  }

  /** The advisor informed the customer about the overrun of the approved baseline (AUT-355, ADR-0025 §1). */
  @Post('orders/:id/overrun/notify')
  @ApiCreatedResponse({ type: WorkshopOverrunNoticeDto })
  recordOverrunNotice(
    @Param('id', ResourceIdPipe) id: string,
    @Body() body: RecordWorkshopOverrunNoticeDto,
  ) {
    return this.overrunNotices.recordNotice(id, body);
  }

  /** AUT-4400: issued parts that limiting cannot remove, and whether they can move to another cost bearer. */
  @Get('orders/:id/extra-work-resolution')
  @ApiOkResponse({ type: WorkshopExtraWorkIssuedDto })
  findIssuedExtraWork(@Param('id', ResourceIdPipe) id: string) {
    return this.extraWork.findIssued(id);
  }

  /** AUT-3871: limit the order to the approved amount, or record that the customer agreed to the extra work. */
  @Post('orders/:id/extra-work-resolution')
  @ApiCreatedResponse({ type: WorkshopExtraWorkResolutionDto })
  resolveExtraWork(
    @Param('id', ResourceIdPipe) id: string,
    @Body() body: ResolveWorkshopExtraWorkDto,
  ) {
    return this.extraWork.resolve(id, body);
  }

  @Post('estimates/:versionId/pdf')
  @ApiCreatedResponse({ type: WorkshopPdfGenerationResponseDto })
  async requestPdf(@Param('versionId', ResourceIdPipe) versionId: string) {
    const result = await this.estimates.requestVersionPdf(versionId);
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

  /**
   * Cloud Tasks entry point. The route param must be `id`: the worker guard
   * compares it with the resource id signed into the task payload.
   */
  @Post('estimates/:id/pdf/worker')
  @PdfWorker('workshop-estimate')
  async generatePdfWorker(@Param('id', ResourceIdPipe) id: string) {
    await this.pdfService.generateNow(id);
  }

  @Get('estimates/:versionId/pdf')
  @ApiProduces('application/pdf')
  async getPdf(
    @Param('versionId', ResourceIdPipe) versionId: string,
    @Res() res: Response,
  ) {
    await servePdfDownload(this.estimates, versionId, res);
  }

  /** Watermarked PDF preview of a DRAFT. Read-only: nothing is stored or frozen, and no browser is involved. */
  @Get('estimates/:versionId/preview')
  @UseGuards(WorkshopEstimatePreviewThrottlerGuard)
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async getPreview(@Param('versionId', ResourceIdPipe) versionId: string) {
    return toInlinePdf(await this.estimates.getDraftPreview(versionId));
  }
}
