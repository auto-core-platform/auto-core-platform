import { Injectable, NotFoundException } from '@nestjs/common';
import type { SignatureRequest } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SignatureRequestService } from '../../signature/signature-request.service.js';
import type {
  AutosignFailedRequestListResponseDto,
  AutosignRetryResponseDto,
} from './autosign-connection.dto.js';
import { resolveAutosignActorUserId } from './autosign-actor.js';

/** At most this many failed requests per connection are listed, newest first. */
export const FAILED_REQUEST_LIST_LIMIT = 100;

/**
 * Settings → autosign → "Fehlgeschlagene Anfragen" (ADR-0049 §5.5): the dead-letter list of one connection and
 * "Erneut versuchen". A failed request that already has a replacement is not listed again. Nothing here carries
 * customer names, emails, signing URLs or provider messages.
 */
@Injectable()
export class AutosignFailedRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly requests: SignatureRequestService,
  ) {}

  async list(
    connectionId: string,
  ): Promise<AutosignFailedRequestListResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertConnection(tenantId, connectionId);
    const rows = await this.prisma.signatureRequest.findMany({
      where: {
        tenant_id: tenantId,
        connection_id: connectionId,
        status: 'FAILED',
        replaced_by: null,
      },
      orderBy: [{ updated_at: 'desc' }, { id: 'asc' }],
      take: FAILED_REQUEST_LIST_LIMIT,
    });
    return { data: rows.map(toFailedRequest) };
  }

  async retry(
    connectionId: string,
    requestId: string,
    idempotencyKey?: string,
  ): Promise<AutosignRetryResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertConnection(tenantId, connectionId);
    const actorUserId = await this.actorUserId(tenantId);
    const created = await this.requests.retryFailed(
      requestId,
      connectionId,
      actorUserId,
      tenantId,
      idempotencyKey,
    );
    return {
      id: created.id,
      replacesId: created.replaces_request_id ?? requestId,
      status: created.status,
    };
  }

  private async assertConnection(tenantId: string, id: string): Promise<void> {
    const found = await this.prisma.autosignConnection.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!found) throw new NotFoundException('autosign connection not found.');
  }

  private actorUserId(tenantId: string): Promise<string> {
    return resolveAutosignActorUserId(
      this.prisma,
      this.tenantContext,
      tenantId,
      'Only tenant owners and admins can manage autosign.',
    );
  }
}

function toFailedRequest(row: SignatureRequest) {
  return {
    id: row.id,
    kind: row.kind,
    channel: row.channel,
    siteId: row.site_id,
    createdAt: row.created_at.toISOString(),
    failedAt: row.updated_at.toISOString(),
    errorType: row.last_error_type,
    errorCode: row.last_error_code,
    attempts: row.dispatch_attempts,
  };
}
