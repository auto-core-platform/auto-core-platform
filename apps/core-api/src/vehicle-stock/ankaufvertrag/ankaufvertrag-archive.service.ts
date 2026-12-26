import { Inject, Injectable, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  PdfStorage,
  type ImmutablePdfObject,
} from '../../common/pdf/pdf-storage.js';
import { resolvePdfStorageBucket } from '../../common/pdf/pdf-bucket.js';
import { DocumentBrandingAssetStorage } from '../../document-branding/document-branding-asset-storage.js';
import { getErrorCode } from '../../invoices/invoice-pdf-archive.helpers.js';
import { brandRenderInputUnavailable } from '../../invoices/invoice-pdf-branding.helpers.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { buildAnkaufvertragDocument } from './ankaufvertrag-pdf.document.js';
import {
  ankaufvertragArchiveIdentity,
  ankaufvertragArchiveKey,
  type AnkaufvertragSnapshot,
} from './ankaufvertrag-snapshot.js';

type ArchiveRef = {
  tenantId: string;
  purchaseId: string;
  snapshotSha256: string;
};

function matchesIdentity(ref: ArchiveRef) {
  const identity = ankaufvertragArchiveIdentity(ref);
  return (metadata: Record<string, string>) =>
    Object.entries(identity).every(([key, value]) => metadata[key] === value);
}

/** Renders a contract and keeps it in the immutable PDF archive, as the sales contract does. */
@Injectable()
export class AnkaufvertragArchiveService {
  constructor(
    private readonly renderer: TypstRenderer,
    private readonly storage: PdfStorage,
    @Optional()
    @Inject(DocumentBrandingAssetStorage)
    private readonly brandingStorage: DocumentBrandingAssetStorage | undefined,
  ) {}

  async renderAndArchive(
    ref: ArchiveRef,
    snapshot: AnkaufvertragSnapshot,
  ): Promise<ImmutablePdfObject> {
    const logoPng = await this.loadLogo(snapshot.branding);
    const pdf = await this.renderer.render({
      tenantId: ref.tenantId,
      ...buildAnkaufvertragDocument(ref.tenantId, snapshot, logoPng),
    });
    const key = ankaufvertragArchiveKey(ref);
    try {
      return await this.storage.publishImmutableObject({
        key,
        body: pdf,
        contentType: 'application/pdf',
        customMetadata: ankaufvertragArchiveIdentity(ref),
      });
    } catch (error) {
      // The same facts were archived before, for example by an earlier version.
      if (getErrorCode(error) !== 412) throw error;
      return this.storage.readImmutableObjectByKey({
        bucket: resolvePdfStorageBucket(),
        key,
        validateMetadata: matchesIdentity(ref),
      });
    }
  }

  async read(
    ref: ArchiveRef,
    pointer: {
      bucket: string;
      key: string;
      generation: string;
      sha256: string;
    },
  ): Promise<Buffer> {
    if (pointer.key !== ankaufvertragArchiveKey(ref)) {
      throw brandRenderInputUnavailable(
        'Purchase contract archive reference is inconsistent.',
      );
    }
    const archive = await this.storage.readImmutableObjectGeneration({
      bucket: pointer.bucket,
      key: pointer.key,
      generation: pointer.generation,
      expectedSha256: pointer.sha256,
      validateMetadata: matchesIdentity(ref),
    });
    return archive.body;
  }

  private async loadLogo(
    branding: AnkaufvertragSnapshot['branding'],
  ): Promise<Buffer | undefined> {
    const logo = branding.logo;
    if (!logo) return undefined;
    const bytes = await this.brandingStorage?.readGeneration(
      logo.bucket,
      logo.key,
      logo.generation,
    );
    if (
      !bytes ||
      createHash('sha256').update(bytes).digest('hex') !== logo.sha256
    ) {
      throw brandRenderInputUnavailable();
    }
    return bytes;
  }
}
