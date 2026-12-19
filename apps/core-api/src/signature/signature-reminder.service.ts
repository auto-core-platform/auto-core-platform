import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SignatureRequest } from '@prisma/client';
import {
  decryptSecretEnvelope,
  secretEnvelopeContext,
} from '../common/crypto/secret-envelope.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SIGNING_URL_SECRET_CONTEXT,
  SignatureConnectionCredentials,
} from './signature-connection-credentials.js';
import { SignatureSubjectHandlerRegistry } from './signature-subject-handler.js';
import { SignatureTransitionService } from './signature-transition.service.js';

/** At most one reminder per 24 h and three per request (ADR-0049 §3.4). */
export const SIGNATURE_REMINDER_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const SIGNATURE_REMINDER_MAX = 3;

/** "Erinnerung senden": the same link email again, with its own outbox key, audited as a request event. */
@Injectable()
export class SignatureReminderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: SignatureConnectionCredentials,
    private readonly handlers: SignatureSubjectHandlerRegistry,
    private readonly transitions: SignatureTransitionService,
  ) {}

  async remind(
    id: string,
    tenantId: string,
    authorize: (request: SignatureRequest) => void,
    actorUserId: string | null,
    now = new Date(),
  ): Promise<SignatureRequest> {
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.signatureRequest.findFirst({
        where: { id, tenant_id: tenantId },
      });
      if (!request) throw new NotFoundException('Signature request not found');
      authorize(request);
      assertCanRemind(request, now);
      const handler = this.handlers.find(request.kind);
      if (!handler?.queueSigningLink) {
        throw conflict('SIGNATURE_REMINDER_UNSUPPORTED');
      }
      const signingUrl = decryptSecretEnvelope(
        request.signing_url_envelope as string,
        secretEnvelopeContext(
          SIGNING_URL_SECRET_CONTEXT,
          request.tenant_id,
          request.id,
        ),
        this.credentials.requireKek(),
      );
      await handler.queueSigningLink(tx, request, {
        signingUrl,
        reminder: true,
        now,
      });
      // The conditional update is the throttle: a second click in the same window matches no row.
      const claimed = await tx.signatureRequest.updateMany({
        where: {
          id: request.id,
          tenant_id: request.tenant_id,
          remind_count: request.remind_count,
        },
        data: {
          remind_count: { increment: 1 },
          last_reminded_at: now,
        },
      });
      if (claimed.count !== 1) throw conflict('SIGNATURE_REMINDER_TOO_SOON');
      await this.transitions.recordEvent(tx, request, {
        type: 'REMINDED',
        at: now,
        actorUserId,
        details: { count: request.remind_count + 1 },
      });
      return tx.signatureRequest.findFirstOrThrow({
        where: { id: request.id, tenant_id: request.tenant_id },
      });
    });
  }
}

function assertCanRemind(request: SignatureRequest, now: Date): void {
  if (
    request.channel !== 'LINK_EMAIL' ||
    !request.signing_url_envelope ||
    (request.status !== 'SENT' && request.status !== 'PARTIALLY_SIGNED')
  ) {
    throw conflict('SIGNATURE_REMINDER_NOT_POSSIBLE');
  }
  if (request.remind_count >= SIGNATURE_REMINDER_MAX) {
    throw conflict('SIGNATURE_REMINDER_LIMIT');
  }
  if (
    request.last_reminded_at &&
    now.getTime() - request.last_reminded_at.getTime() <
      SIGNATURE_REMINDER_MIN_INTERVAL_MS
  ) {
    throw conflict('SIGNATURE_REMINDER_TOO_SOON');
  }
}

function conflict(code: string): ConflictException {
  return new ConflictException({
    code,
    message: 'A reminder cannot be sent for this signature request now.',
  });
}
