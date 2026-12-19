import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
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
import { PrismaService } from '../prisma/prisma.service.js';
import { resolveAutosignActorUserId } from '../settings/autosign/autosign-actor.js';
import {
  ReplaceSignatureRequestDto,
  SignatureRefreshResponseDto,
  SignatureRequestResponseDto,
  SignedDocumentLinkResponseDto,
} from './signature-request.dto.js';
import { toSignatureRequestDto } from './signature-request.mapper.js';
import { SignatureRefreshService } from './signature-refresh.service.js';
import { SignatureReminderService } from './signature-reminder.service.js';
import { SignatureRequestService } from './signature-request.service.js';
import { SignatureSignedDocumentService } from './signature-signed-document.service.js';

/** The permission of the request's kind: the route guard accepts either, the handler asks for the right one. */
const REFRESH_PERMISSION: Record<SignatureRequest['kind'], PermissionId> = {
  WORKSHOP_ESTIMATE: 'workshop.estimate.signature.request',
  CUSTOMER_PRIVACY_DECLARATION: 'customer.privacy.signature.request',
};

/** Reading a stored signed document needs the read permission of its subject (ADR-0049 §8.1). */
const READ_PERMISSION: Record<SignatureRequest['kind'], PermissionId> = {
  WORKSHOP_ESTIMATE: 'workshop.estimate.read',
  CUSTOMER_PRIVACY_DECLARATION: 'customer.consent.read',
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
    private readonly requests: SignatureRequestService,
    private readonly reminders: SignatureReminderService,
    private readonly signedDocuments: SignatureSignedDocumentService,
    private readonly prisma: PrismaService,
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
    const authorize = await this.authorizer(REFRESH_PERMISSION);
    const { request, refreshed } = await this.refreshService.refresh(
      id,
      tenantId,
      new Date(),
      authorize,
    );
    return {
      id: request.id,
      status: request.status,
      lastObservedAt: request.last_observed_at?.toISOString() ?? null,
      refreshed,
    };
  }

  /** "Erinnerung senden": the signing link again, at most once per 24 h and three times. */
  @Post(':id/remind')
  @HttpCode(200)
  @ApiOkResponse({ type: SignatureRequestResponseDto })
  @ApiConflictResponse({
    description: 'No reminder is possible (not a sent link, too soon, limit).',
  })
  async remind(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<SignatureRequestResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorize = await this.authorizer(REFRESH_PERMISSION);
    const request = await this.reminders.remind(
      id,
      tenantId,
      authorize,
      await this.actorUserId(tenantId),
    );
    return toSignatureRequestDto(request);
  }

  /** "Neu senden": the old request is cancelled (`REPLACED`) and a new one with a new folder is created. */
  @Post(':id/replace')
  @ApiCreatedResponse({ type: SignatureRequestResponseDto })
  @ApiConflictResponse({ description: 'The request was already signed.' })
  async replace(
    @Param('id', ResourceIdPipe) id: string,
    @Body() body: ReplaceSignatureRequestDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<SignatureRequestResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorize = await this.authorizer(REFRESH_PERMISSION);
    const replaced = await this.requests.replace(
      id,
      await this.actorUserId(tenantId),
      tenantId,
      {
        channel: body.channel,
        targetClientId: body.clientId,
        recipientEmail: body.recipientEmail,
        clientRequestKey: idempotencyKey?.trim() || undefined,
      },
      authorize,
    );
    return toSignatureRequestDto(replaced);
  }

  /** "Anfrage zurückziehen": cancelled in ACP (`WITHDRAWN`); autosign has no cancel call. */
  @Post(':id/withdraw')
  @HttpCode(200)
  @ApiOkResponse({ type: SignatureRequestResponseDto })
  async withdraw(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<SignatureRequestResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorize = await this.authorizer(REFRESH_PERMISSION);
    const request = await this.requests.withdraw(
      id,
      await this.actorUserId(tenantId),
      tenantId,
      authorize,
    );
    return toSignatureRequestDto(request);
  }

  /** The stored signed PDF as a short-lived read link (at most 15 minutes). */
  @Get(':id/signed-document')
  @ApiOkResponse({ type: SignedDocumentLinkResponseDto })
  async signedDocument(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<SignedDocumentLinkResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorize = await this.authorizer(READ_PERMISSION);
    const link = await this.signedDocuments.readLink(id, tenantId, authorize);
    return {
      url: link.url,
      expiresAt: link.expiresAt.toISOString(),
      filename: link.filename,
    };
  }

  private actorUserId(tenantId: string): Promise<string> {
    return resolveAutosignActorUserId(
      this.prisma,
      this.tenantContext,
      tenantId,
      'Only a signed-in member can change a signature request.',
    );
  }

  /** Throws 403 for a request whose kind needs a permission the member does not hold. */
  private async authorizer(
    permissions: Record<SignatureRequest['kind'], PermissionId>,
  ): Promise<(request: SignatureRequest) => void> {
    const access = await this.resolver.resolveUser(
      this.tenantContext.getAuthenticatedUser(),
    );
    return (found) => {
      if (!access?.permissions.has(permissions[found.kind])) {
        throw forbiddenPermission();
      }
    };
  }
}
