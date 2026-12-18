import { Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { SignatureRefreshResponseDto } from './signature-request.dto.js';
import { SignatureRefreshService } from './signature-refresh.service.js';

/** Single-request routes of the signature core (ADR-0049 §8.1). Session auth; the permission is the kind's. */
@ApiTags('signature')
@Controller('signature-requests')
@UseGuards(PermissionGuard)
export class SignatureRequestController {
  constructor(
    private readonly refreshService: SignatureRefreshService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** "Status aktualisieren": the single-folder sync, at most once per 30 s per request. */
  @Post(':id/refresh')
  @HttpCode(200)
  @ApiOkResponse({ type: SignatureRefreshResponseDto })
  @ApiTooManyRequestsResponse({ description: 'Refreshed less than 30 s ago.' })
  @ApiConflictResponse({ description: 'The connection is paused or retired.' })
  @ApiServiceUnavailableResponse({ description: 'autosign is unreachable.' })
  async refresh(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<SignatureRefreshResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { request, refreshed } = await this.refreshService.refresh(
      id,
      tenantId,
    );
    return {
      id: request.id,
      status: request.status,
      lastObservedAt: request.last_observed_at?.toISOString() ?? null,
      refreshed,
    };
  }
}
