import { Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { SignatureRequest } from '@prisma/client';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import type { PermissionId } from '../permissions/permission-catalogue.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { SignatureRefreshResponseDto } from './signature-request.dto.js';
import { SignatureRefreshService } from './signature-refresh.service.js';

/** The permission of the request's kind: the route guard accepts either, the handler asks for the right one. */
const REFRESH_PERMISSION: Record<SignatureRequest['kind'], PermissionId> = {
  WORKSHOP_ESTIMATE: 'workshop.estimate.signature.request',
  CUSTOMER_PRIVACY_DECLARATION: 'customer.privacy.signature.request',
};

/** Single-request routes of the signature core (ADR-0049 §8.1). Session auth; the permission is the kind's. */
@ApiTags('signature')
@Controller('signature-requests')
@UseGuards(PermissionGuard)
export class SignatureRequestController {
  constructor(
    private readonly refreshService: SignatureRefreshService,
    private readonly tenantContext: TenantContextService,
    private readonly resolver: PermissionResolver,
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
    const access = await this.resolver.resolveUser(
      this.tenantContext.getAuthenticatedUser(),
    );
    const { request, refreshed } = await this.refreshService.refresh(
      id,
      tenantId,
      new Date(),
      (found) => {
        if (!access?.permissions.has(REFRESH_PERMISSION[found.kind])) {
          throw forbiddenPermission();
        }
      },
    );
    return {
      id: request.id,
      status: request.status,
      lastObservedAt: request.last_observed_at?.toISOString() ?? null,
      refreshed,
    };
  }
}
