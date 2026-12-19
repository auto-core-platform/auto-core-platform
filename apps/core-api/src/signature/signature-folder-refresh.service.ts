import { Inject, Injectable } from '@nestjs/common';
import type { AutosignConnection, SignatureRequest } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SignatureObservationService,
  type ObservationResult,
} from './signature-observation.service.js';
import {
  SIGNATURE_PROVIDER,
  SignatureProviderError,
  type SignatureProviderConnection,
  type SignatureProviderPort,
} from './signature-provider.port.js';
import { SignatureRequestService } from './signature-request.service.js';
import { isTerminalSignatureStatus } from './signature-status.js';
import { SignatureSubjectHandlerRegistry } from './signature-subject-handler.js';

export type FolderRefreshResult = {
  /** `NOT_FOUND`: autosign does not know the folder (yet), e.g. a dispatch that has not run. */
  observation: ObservationResult | 'NOT_FOUND';
  /** The subject handler's `afterRefresh` cancelled the request. */
  cancelled: boolean;
};

/**
 * The single-folder path (ADR-0049 §5.4) shared by the reconcile job and "Status aktualisieren": read
 * `GET signature-folder-info/{id}`, process it like a poll entry (`Pending` is never acknowledged), then let the
 * subject handler decide whether a request that is still open is cancelled.
 */
@Injectable()
export class SignatureFolderRefreshService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(SIGNATURE_PROVIDER)
    private readonly provider: SignatureProviderPort,
    private readonly observations: SignatureObservationService,
    private readonly handlers: SignatureSubjectHandlerRegistry,
    private readonly requests: SignatureRequestService,
  ) {}

  async refresh(input: {
    connection: AutosignConnection;
    credentials: SignatureProviderConnection;
    request: SignatureRequest;
    now: Date;
  }): Promise<FolderRefreshResult> {
    const { connection, credentials, request, now } = input;
    let observationResult: FolderRefreshResult['observation'];
    try {
      const observation = await this.provider.fetchStatus(
        credentials,
        request.external_folder_id,
      );
      observationResult = await this.observations.process({
        connection,
        credentials,
        observation,
        now,
      });
    } catch (error) {
      if (
        error instanceof SignatureProviderError &&
        error.type === 'NOT_FOUND'
      ) {
        return { observation: 'NOT_FOUND', cancelled: false };
      }
      throw error;
    }
    return {
      observation: observationResult,
      cancelled: await this.applyHandlerDecision(request, now),
    };
  }

  private async applyHandlerDecision(
    original: SignatureRequest,
    now: Date,
  ): Promise<boolean> {
    const handler = this.handlers.find(original.kind);
    if (!handler?.afterRefresh) return false;
    const current = await this.prisma.signatureRequest.findFirst({
      where: { id: original.id, tenant_id: original.tenant_id },
    });
    if (!current || isTerminalSignatureStatus(current.status)) return false;
    const decision = await handler.afterRefresh(current, now);
    if (decision.action !== 'CANCEL') return false;
    const cancelled = await this.prisma.$transaction((tx) =>
      this.requests.cancelInTx(tx, current, decision.reason, null, now),
    );
    return cancelled.status === 'CANCELLED';
  }
}
