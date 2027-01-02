import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiFoundResponse,
  ApiGoneResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { Public } from '../../common/decorators/public.decorator.js';
import { ESTIMATE_APPROVAL_IP_THROTTLER } from './public-estimate-approval.constants.js';
import {
  PublicEstimateDecisionDto,
  PublicEstimateSelectionDto,
  PublicEstimateQuestionDto,
} from './public-estimate-approval.dto.js';
import {
  PublicWithdrawalService,
  type PublicWithdrawalStatus,
} from '../distance-contract/public-withdrawal.service.js';
import {
  PublicEstimateApprovalService,
  type PublicApprovalRequestMeta,
  type PublicEstimateDecisionResult,
  type PublicEstimateReadResult,
  type PublicEstimateWorkshopContact,
} from './public-estimate-approval.service.js';

function requestMetaOf(request: Request): PublicApprovalRequestMeta {
  return {
    ip: request.ip ?? null,
    userAgent: headerValue(request.headers['user-agent']),
    acceptLanguage: headerValue(request.headers['accept-language']),
  };
}

function headerValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }
  return value ?? null;
}

/**
 * The unauthenticated approval route for a sent estimate (ADR-0025 §7, AUT-373). The token in the path is the
 * only credential. The route is marked @Public so the session guard skips it, and it is not an API-key route.
 */
@ApiTags('public-estimate-approvals')
@Controller('public/estimate-approvals')
export class PublicEstimateApprovalController {
  constructor(
    private readonly approvals: PublicEstimateApprovalService,
    private readonly withdrawals: PublicWithdrawalService,
  ) {}

  @Public()
  @Get(':token')
  @Throttle({ [ESTIMATE_APPROVAL_IP_THROTTLER]: { limit: 120, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Read a sent estimate by its approval link',
    description:
      'Repeatable and read-only. It never consumes the token. While the estimate can be decided, `decision` is null. After the customer decided, the link stays readable and `decision` holds the answer and its time.',
  })
  @ApiOkResponse({ description: 'The estimate document fields to show.' })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiGoneResponse({
    description:
      'The link or estimate expired, or a new version replaced the estimate.',
  })
  @ApiConflictResponse({
    description: 'The estimate can no longer be decided.',
  })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  read(@Param('token') token: string): Promise<PublicEstimateReadResult> {
    return this.approvals.read(token);
  }

  @Public()
  @Get(':token/contact')
  @Throttle({ [ESTIMATE_APPROVAL_IP_THROTTLER]: { limit: 120, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Read the phone number of the workshop behind an approval link',
    description:
      'Also answers for expired, used and replaced links, so that the customer can still call.',
  })
  @ApiOkResponse({ description: 'The phone number, or null.' })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  contact(
    @Param('token') token: string,
  ): Promise<PublicEstimateWorkshopContact> {
    return this.approvals.contact(token);
  }

  @Public()
  @Post(':token/questions')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ [ESTIMATE_APPROVAL_IP_THROTTLER]: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Ask the workshop a question about a sent estimate',
    description:
      'The estimate keeps its status and the link stays usable. The advisor gets a task with the question.',
  })
  @ApiNoContentResponse({ description: 'The question was received.' })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiGoneResponse({ description: 'The link has expired or was used.' })
  @ApiConflictResponse({
    description: 'The estimate can no longer be decided.',
  })
  @ApiUnprocessableEntityResponse({ description: 'The question is empty.' })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  ask(
    @Param('token') token: string,
    @Body() body: PublicEstimateQuestionDto,
  ): Promise<void> {
    return this.approvals.ask(token, body.question);
  }

  @Public()
  @Get(':token/tyre-photos/:position')
  @Throttle({ [ESTIMATE_APPROVAL_IP_THROTTLER]: { limit: 120, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Redirect to a short-lived signed URL for a tyre report photo',
    description:
      'Validates the approval token and redirects to a short-lived signed read URL for the frozen wheel photo.',
  })
  @ApiFoundResponse({ description: 'Redirects to the signed photo URL.' })
  @ApiNotFoundResponse({ description: 'The link or photo is not valid.' })
  @ApiGoneResponse({ description: 'The link has expired or was used.' })
  @ApiConflictResponse({
    description: 'The estimate can no longer be decided.',
  })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  async readTyrePhoto(
    @Param('token') token: string,
    @Param('position') position: string,
    @Res() response: Response,
  ): Promise<void> {
    const signedUrl = await this.approvals.readTyrePhotoUrl(token, position);
    response.redirect(HttpStatus.FOUND, signedUrl);
  }

  @Public()
  @Get(':token/pdf')
  @Throttle({ [ESTIMATE_APPROVAL_IP_THROTTLER]: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Download the PDF of a decided estimate by its approval link',
    description:
      'Serves the archived PDF of the version the customer decided through this link.',
  })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({
    description: 'The link is not valid, or the PDF is not ready yet.',
  })
  @ApiGoneResponse({ description: 'The link has expired.' })
  @ApiConflictResponse({ description: 'The estimate has no decision yet.' })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  async readPdf(
    @Param('token') token: string,
    @Res() response: Response,
  ): Promise<void> {
    const pdf = await this.approvals.readPdf(token);
    response.set({
      'Content-Type': pdf.contentType,
      'Content-Disposition': `attachment; filename="${pdf.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      'Content-Length': String(pdf.contentLength),
      'Cache-Control': 'no-store',
    });
    await pipeline(pdf.stream, response);
  }

  @Public()
  @Post(':token/selection')
  @HttpCode(HttpStatus.OK)
  @Throttle({ [ESTIMATE_APPROVAL_IP_THROTTLER]: { limit: 120, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Price a selection of tasks of a sent estimate',
    description:
      'Read-only: returns net, VAT and gross without the declined optional tasks. It never consumes the token.',
  })
  @ApiOkResponse({ description: 'The totals of the selection.' })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiGoneResponse({ description: 'The link has expired or was used.' })
  @ApiUnprocessableEntityResponse({
    description: 'The selection is not possible.',
  })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  quote(
    @Param('token') token: string,
    @Body() body: PublicEstimateSelectionDto,
  ) {
    return this.approvals.quote(token, body.declined_task_keys);
  }

  @Public()
  @Get(':token/withdrawal')
  @Throttle({ [ESTIMATE_APPROVAL_IP_THROTTLER]: { limit: 120, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Read whether the order of a link can be withdrawn from',
    description:
      'Null for a link without a distance contract. Answers also after the link expired.',
  })
  @ApiOkResponse({ description: 'The withdrawal period and receipt.' })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  readWithdrawal(
    @Param('token') token: string,
  ): Promise<PublicWithdrawalStatus> {
    return this.withdrawals.status(token);
  }

  @Public()
  @Post(':token/withdrawal')
  @HttpCode(HttpStatus.OK)
  @Throttle({ [ESTIMATE_APPROVAL_IP_THROTTLER]: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Withdraw from a distance contract by its approval link',
    description:
      'Records the withdrawal once, mails the receipt and notifies the workshop. Repeating it returns the first receipt.',
  })
  @ApiOkResponse({ description: 'The recorded withdrawal.' })
  @ApiNotFoundResponse({
    description: 'The link is not valid or there is nothing to withdraw from.',
  })
  @ApiGoneResponse({ description: 'The withdrawal period has ended.' })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  withdraw(
    @Param('token') token: string,
    @Req() request: Request,
  ): Promise<PublicWithdrawalStatus> {
    return this.withdrawals.withdraw(token, requestMetaOf(request));
  }

  @Public()
  @Post(':token')
  @HttpCode(HttpStatus.OK)
  @Throttle({ [ESTIMATE_APPROVAL_IP_THROTTLER]: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Approve or decline a sent estimate by its approval link',
    description:
      'Consumes the token and records the decision with its evidence. Approval needs the legal confirmations and the typed name.',
  })
  @ApiOkResponse({ description: 'The decision that was recorded.' })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiGoneResponse({ description: 'The link has expired or was used.' })
  @ApiConflictResponse({
    description: 'The estimate can no longer be decided.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'The confirmations for an approval are missing.',
  })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  decide(
    @Param('token') token: string,
    @Body() body: PublicEstimateDecisionDto,
    @Req() request: Request,
  ): Promise<PublicEstimateDecisionResult> {
    return this.approvals.decide(token, body, requestMetaOf(request));
  }
}
