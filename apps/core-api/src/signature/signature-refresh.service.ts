import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AutosignConnection, SignatureRequest } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { SignatureConnectionCredentials } from './signature-connection-credentials.js';
import { SignatureConnectionHealthService } from './signature-connection-health.service.js';
import { SignatureFolderRefreshService } from './signature-folder-refresh.service.js';
import { SignatureProviderError } from './signature-provider.port.js';
import { isTerminalSignatureStatus } from './signature-status.js';

/** "Status aktualisieren": at most once per request in this window (ADR-0049 §5.4). */
export const SIGNATURE_REFRESH_THROTTLE_MS = 30 * 1000;

export type SignatureRefreshResult = {
  request: SignatureRequest;
  /** False when the request was already final and no provider call was needed. */
  refreshed: boolean;
};

/** The manual single-folder refresh of one request, throttled to once per 30 s. */
@Injectable()
export class SignatureRefreshService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: SignatureConnectionCredentials,
    private readonly refresher: SignatureFolderRefreshService,
    private readonly health: SignatureConnectionHealthService,
  ) {}

  async refresh(
    requestId: string,
    tenantId: string,
    now = new Date(),
    authorize: (request: SignatureRequest) => void = () => undefined,
  ): Promise<SignatureRefreshResult> {
    const request = await this.prisma.signatureRequest.findFirst({
      where: { id: requestId, tenant_id: tenantId },
    });
    if (!request) throw new NotFoundException('Signature request not found');
    // The permission of the request's kind, before the throttle is spent or the provider is asked.
    authorize(request);
    await this.claimThrottle(request, now);
    if (isTerminalSignatureStatus(request.status)) {
      return { request, refreshed: false };
    }
    const connection = await this.usableConnection(request);
    try {
      await this.refresher.refresh({
        connection,
        credentials: this.credentials.resolve(connection),
        request,
        now,
      });
    } catch (error) {
      if (!(error instanceof SignatureProviderError)) throw error;
      await this.health.recordProviderFailure(connection, error, now);
      throw new ServiceUnavailableException({
        code: 'AUTOSIGN_UNREACHABLE',
        message: 'autosign could not be reached.',
      });
    }
    const updated = await this.prisma.signatureRequest.findFirst({
      where: { id: request.id, tenant_id: tenantId },
    });
    return { request: updated ?? request, refreshed: true };
  }

  /** The request's connection, or 409 when it is retired, disabled or paused. */
  private async usableConnection(
    request: SignatureRequest,
  ): Promise<AutosignConnection> {
    const connection = await this.prisma.autosignConnection.findFirst({
      where: { id: request.connection_id, tenant_id: request.tenant_id },
    });
    if (!connection || connection.retired_at || !connection.enabled) {
      throw new ConflictException({
        code: 'AUTOSIGN_CONNECTION_RETIRED',
        message: 'The autosign connection is not available.',
      });
    }
    if (connection.paused_at) {
      throw new ConflictException({
        code: 'AUTOSIGN_CONNECTION_PAUSED',
        message: 'The autosign connection is paused.',
      });
    }
    return connection;
  }

  /** One conditional update decides: the second call inside the window matches no row and gets 429. */
  private async claimThrottle(
    request: SignatureRequest,
    now: Date,
  ): Promise<void> {
    const windowStart = new Date(now.getTime() - SIGNATURE_REFRESH_THROTTLE_MS);
    const claimed = await this.prisma.signatureRequest.updateMany({
      where: {
        id: request.id,
        tenant_id: request.tenant_id,
        OR: [
          { last_refresh_requested_at: null },
          { last_refresh_requested_at: { lte: windowStart } },
        ],
      },
      data: { last_refresh_requested_at: now },
    });
    if (claimed.count !== 1) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: 'SIGNATURE_REFRESH_THROTTLED',
          message:
            'The status was refreshed a moment ago. Try again in 30 seconds.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
