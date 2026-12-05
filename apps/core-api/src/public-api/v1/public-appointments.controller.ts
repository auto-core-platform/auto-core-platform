import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiExtension,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { ApiKeyRequest } from '../api-keys/api-key.guard.js';
import { DryRunSelfHandled } from '../../dry-run/dry-run.decorators.js';
import { ApiKeyRequestAuditInterceptor } from '../api-keys/api-key-request-audit.interceptor.js';
import { RequirePublicApiScope } from '../decorators/require-public-api-scope.decorator.js';
import { PUBLIC_API_KEY_SCHEME } from '../public-api.constants.js';
import {
  CreatePublicAppointmentDto,
  PublicAppointmentDryRunResultDto,
  PublicAppointmentRequestResultDto,
  PublicAppointmentSlotsDto,
  PublicAppointmentSlotsQueryDto,
} from './dto/public-appointments.dto.js';
import { PublicAppointmentsService } from './public-appointments.service.js';

function isDryRun(query: string | undefined, header: string | undefined) {
  return query === 'true' || header?.trim().toLowerCase() === 'true';
}

/** Session members can pass the permission guard on key operations; only an API key may call these routes. */
function requireApiKeyId(request: ApiKeyRequest): string {
  const principal = request.apiKeyPrincipal;
  if (!principal) {
    throw new ForbiddenException('This endpoint requires a tenant API key.');
  }
  return principal.apiKeyId;
}

/**
 * Public appointment API (ADR-0042 section 4). These routes call the MCP write pipeline through
 * PublicAppointmentsService; there is no booking service call in this controller.
 */
@ApiTags('public-api')
@ApiSecurity(PUBLIC_API_KEY_SCHEME)
@UseInterceptors(ApiKeyRequestAuditInterceptor)
@Controller('public/v1/appointments')
export class PublicAppointmentsController {
  constructor(private readonly appointments: PublicAppointmentsService) {}

  @Post()
  @HttpCode(202)
  @DryRunSelfHandled()
  @RequirePublicApiScope('appointments:write')
  @ApiExtension('x-required-scopes', ['appointments:write'])
  @ApiOperation({
    summary:
      'Request a workshop appointment (held for human approval; dry_run previews only)',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'UUID. Required for a live request; it is the command id.',
  })
  @ApiAcceptedResponse({ type: PublicAppointmentRequestResultDto })
  @ApiOkResponse({
    description: 'Dry run preview.',
    type: PublicAppointmentDryRunResultDto,
  })
  @ApiBadRequestResponse({ description: 'IDEMPOTENCY_KEY_REQUIRED' })
  @ApiConflictResponse({
    description:
      'PUBLIC_API_SLOT_UNAVAILABLE, MCP_COMMAND_IDEMPOTENCY_CONFLICT or MCP_COMMAND_IN_FLIGHT',
  })
  @ApiUnprocessableEntityResponse({
    description: 'PUBLIC_API_SITE_INVALID or PUBLIC_API_APPOINTMENT_INVALID',
  })
  async request(
    @Req() request: ApiKeyRequest,
    @Res({ passthrough: true }) response: Response,
    @Body() body: CreatePublicAppointmentDto,
    @Query('dry_run') dryRunQuery: string | undefined,
    @Headers('x-dry-run') dryRunHeader: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ): Promise<
    PublicAppointmentRequestResultDto | PublicAppointmentDryRunResultDto
  > {
    const dryRun = isDryRun(dryRunQuery, dryRunHeader);
    if (dryRun) {
      response.status(200);
    }
    return this.appointments.request(requireApiKeyId(request), body, {
      dryRun,
      idempotencyKey,
    });
  }

  @Get('slots')
  @RequirePublicApiScope('appointments:write')
  @ApiExtension('x-required-scopes', ['appointments:write'])
  @ApiOperation({
    summary: 'List free appointment start times of a site (no bay is shown)',
  })
  @ApiOkResponse({ type: PublicAppointmentSlotsDto })
  slots(
    @Req() request: ApiKeyRequest,
    @Query() query: PublicAppointmentSlotsQueryDto,
  ): Promise<PublicAppointmentSlotsDto> {
    requireApiKeyId(request);
    return this.appointments.listSlots(query);
  }
}
