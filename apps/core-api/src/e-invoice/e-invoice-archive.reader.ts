import { Readable } from 'node:stream';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { EInvoiceArtifactKind } from './e-invoice-stage.js';

export const E_INVOICE_NOT_READY_CODE = 'E_INVOICE_NOT_READY';

/** The invoice or the credit note that a structured document belongs to. */
export type EInvoiceParent = { invoiceId: string } | { creditNoteId: string };

const INCLUDE = {
  artifacts: true,
  dispatches: { orderBy: { createdAt: 'desc' } },
  invoice: { select: { invoice_number: true, customer_id: true } },
  credit_note: {
    select: {
      credit_number: true,
      original_invoice: { select: { customer_id: true } },
    },
  },
} satisfies Prisma.EInvoiceDocumentInclude;

export type OwnedEInvoice = Prisma.EInvoiceDocumentGetPayload<{
  include: typeof INCLUDE;
}>;

export type EInvoiceFile = {
  filename: string;
  contentType: string;
  body: Buffer;
};

export const publicationOf = (document: OwnedEInvoice) =>
  document.dispatches.find((row) => row.operation === 'PUBLISH');

export const billedCustomerId = (document: OwnedEInvoice): string | null =>
  document.invoice?.customer_id ??
  document.credit_note?.original_invoice.customer_id ??
  null;

export const documentNumber = (document: OwnedEInvoice): string =>
  document.invoice?.invoice_number ??
  document.credit_note?.credit_number ??
  document.id;

/** What goes to the recipient: the hybrid where there is one, otherwise the standalone XML. */
export const deliveredKind = (profileCode: string): EInvoiceArtifactKind =>
  profileCode === 'ZUGFERD_EN16931' ? 'HYBRID' : 'XML';

const notReady = () =>
  new ConflictException({
    code: E_INVOICE_NOT_READY_CODE,
    message: 'The e-invoice is not archived and verified yet.',
  });

/**
 * The only way to the bytes of a structured document (AUT-4300): a verified generation of a
 * complete publication, checked against the recorded digest. Staging is never read.
 */
export async function readArchivedArtifact(
  storage: PdfStorage,
  document: OwnedEInvoice,
  kind: EInvoiceArtifactKind,
): Promise<EInvoiceFile> {
  const artifact = document.artifacts.find((row) => row.kind === kind);
  if (publicationOf(document)?.state !== 'READY' || !artifact) throw notReady();
  const stored = await storage.readImmutableObjectGeneration({
    bucket: artifact.bucket,
    key: artifact.object_key,
    generation: artifact.object_generation,
    expectedSha256: artifact.sha256,
    validateMetadata: (metadata) =>
      metadata.document_id === document.id && metadata.artifact_kind === kind,
  });
  const extension = kind === 'XML' ? 'xml' : 'pdf';
  const number = documentNumber(document).replace(/[^A-Za-z0-9._-]+/g, '-');
  return {
    filename: `${number}.${extension}`,
    contentType: artifact.media_type,
    body: stored.body,
  };
}

/**
 * The archived hybrid of a ZUGFeRD document for a caller that hands out a link instead of bytes;
 * the generation is read and verified first. Null for every other document. The caller has already
 * scoped the parent to its tenant and site.
 */
export async function archivedHybridObject(
  db: Pick<PrismaService, 'eInvoiceDocument'>,
  storage: PdfStorage,
  tenantId: string,
  parent: EInvoiceParent,
): Promise<{ bucket: string; key: string } | null> {
  const document = await db.eInvoiceDocument.findFirst({
    where: {
      tenant_id: tenantId,
      ...('invoiceId' in parent
        ? { invoice_id: parent.invoiceId }
        : { credit_note_id: parent.creditNoteId }),
    },
    include: INCLUDE,
  });
  if (!document || deliveredKind(document.profile_code) !== 'HYBRID') {
    return null;
  }
  await readArchivedArtifact(storage, document, 'HYBRID');
  const artifact = document.artifacts.find((row) => row.kind === 'HYBRID')!;
  return { bucket: artifact.bucket, key: artifact.object_key };
}

/** Tenant, persisted site and the current site grants, checked on every access (EI16). */
@Injectable()
export class EInvoiceArchiveReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly storage: PdfStorage,
  ) {}

  /**
   * The structured document of an accessible parent, or null when the parent is an ordinary one.
   * A parent outside the tenant or the caller's sites does not exist.
   */
  async find(parent: EInvoiceParent): Promise<OwnedEInvoice | null> {
    const tenantId = await this.tenantContext.getTenantId();
    const sites = await this.siteContext.listAuthorizedSiteIds();
    const where = { tenant_id: tenantId, site_id: { in: sites } };
    const owner =
      'invoiceId' in parent
        ? await this.prisma.client.invoice.findFirst({
            where: { ...where, id: parent.invoiceId },
            select: { id: true },
          })
        : await this.prisma.client.creditNote.findFirst({
            where: { ...where, id: parent.creditNoteId },
            select: { id: true },
          });
    if (!owner) throw new NotFoundException('Document not found');
    return this.prisma.eInvoiceDocument.findFirst({
      where: {
        ...where,
        ...('invoiceId' in parent
          ? { invoice_id: parent.invoiceId }
          : { credit_note_id: parent.creditNoteId }),
      },
      include: INCLUDE,
    });
  }

  async requireDocument(parent: EInvoiceParent): Promise<OwnedEInvoice> {
    const document = await this.find(parent);
    if (!document) throw new NotFoundException('E-invoice not found');
    return document;
  }

  async download(
    parent: EInvoiceParent,
    kind: EInvoiceArtifactKind,
  ): Promise<EInvoiceFile> {
    return readArchivedArtifact(
      this.storage,
      await this.requireDocument(parent),
      kind,
    );
  }

  /**
   * The legal PDF of a ZUGFeRD document is the archived hybrid, never a fresh rendering. Null for
   * every other document, whose ordinary PDF route stays as it is. The hybrid itself is only read
   * after the access check.
   */
  async legalPdf(parent: EInvoiceParent) {
    const document = await this.prisma.eInvoiceDocument.findFirst({
      where: {
        tenant_id: await this.tenantContext.getTenantId(),
        ...('invoiceId' in parent
          ? { invoice_id: parent.invoiceId }
          : { credit_note_id: parent.creditNoteId }),
      },
      select: { profile_code: true },
    });
    if (!document || deliveredKind(document.profile_code) !== 'HYBRID') {
      return null;
    }
    const { body, ...file } = await this.download(parent, 'HYBRID');
    return { ...file, stream: Readable.from(body), contentLength: body.length };
  }
}
