import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SignatureRequest } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import {
  decryptSecretEnvelope,
  secretEnvelopeContext,
} from '../common/crypto/secret-envelope.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SIGNING_URL_SECRET_CONTEXT,
  SignatureConnectionCredentials,
} from './signature-connection-credentials.js';

/**
 * "Link anzeigen" (AUT-2735): decrypts the signing URL of an open request for the advisor to hand over. The URL is
 * returned in the response body only: it is never logged, and the audit row records that it was shown, not what it was.
 */
@Injectable()
export class SignatureSigningLinkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: SignatureConnectionCredentials,
    private readonly audit: AuditService,
  ) {}

  async reveal(
    id: string,
    tenantId: string,
    authorize: (request: SignatureRequest) => void,
  ): Promise<string> {
    const request = await this.prisma.signatureRequest.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!request) throw new NotFoundException('Signature request not found');
    authorize(request);
    const open =
      request.status === 'SENT' || request.status === 'PARTIALLY_SIGNED';
    if (!open || !request.signing_url_envelope) {
      throw new ConflictException({
        code: 'SIGNATURE_LINK_NOT_AVAILABLE',
        message: 'The signing link of this request cannot be shown.',
      });
    }
    const url = decryptSecretEnvelope(
      request.signing_url_envelope,
      secretEnvelopeContext(
        SIGNING_URL_SECRET_CONTEXT,
        request.tenant_id,
        request.id,
      ),
      this.credentials.requireKek(),
    );
    await this.audit.recordTenantMutation({
      entityType: 'SignatureRequest',
      entityId: request.id,
      action: 'UPDATE',
      source: 'signature',
      before: null,
      after: { signingLinkShown: true },
      diff: { signingLinkShown: { from: false, to: true } },
    });
    return url;
  }
}
