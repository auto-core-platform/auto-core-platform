import { Injectable, NotFoundException } from '@nestjs/common';
import type { SignatureRequest } from '@prisma/client';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** A short-lived read link to the signed PDF that ACP stored (ADR-0049 §7.1), like the estimate PDF links. */
@Injectable()
export class SignatureSignedDocumentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PdfStorage,
  ) {}

  async readLink(
    id: string,
    tenantId: string,
    authorize: (request: SignatureRequest) => void,
  ): Promise<{ url: string; expiresAt: Date; filename: string }> {
    const request = await this.prisma.signatureRequest.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!request) throw new NotFoundException('Signature request not found');
    authorize(request);
    if (!request.signed_pdf_key) {
      throw new NotFoundException({
        code: 'SIGNED_DOCUMENT_NOT_AVAILABLE',
        message: 'There is no signed document for this request.',
      });
    }
    const filename = `signiert-${request.id}.pdf`;
    const link = await this.storage.createSignedReadUrl({
      bucket: request.signed_pdf_bucket,
      key: request.signed_pdf_key,
      filename,
    });
    return { ...link, filename };
  }
}
