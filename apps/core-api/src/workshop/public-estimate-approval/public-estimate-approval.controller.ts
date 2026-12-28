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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator.js';
import { ESTIMATE_APPROVAL_IP_THROTTLER } from './public-estimate-approval.constants.js';
import {
  PublicEstimateDecisionDto,
  PublicEstimateSelectionDto,
} from './public-estimate-approval.dto.js';
import {
  PublicEstimateApprovalService,
  type PublicApprovalRequestMeta,
  type PublicEstimateDecisionResult,
  type PublicEstimateReadResult,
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
  constructor(private readonly approvals: PublicEstimateApprovalService) {}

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
