import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { INestApplication } from '@nestjs/common';
import {
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  BUNDLED_DEMO_BRANDING_BUCKET,
  DocumentBrandingAssetStorage,
} from '../document-branding/document-branding-asset-storage.js';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { InvoicePdfRenderer } from '../invoices/invoice-pdf.renderer.js';
import { InvoicePdfService } from '../invoices/invoice-pdf.service.js';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import type {
  ImmutablePdfArchive,
  ImmutablePdfObject,
  PdfArchiveIdentityMetadata,
  PdfArchiveObjectMetadata,
} from '../common/pdf/pdf-storage.js';

/** Must match `TEST_LOGO_BYTES` in invoice-branding archive test utils (seed fixture logo). */
const TEST_LOGO_BYTES = Buffer.from('AUT-323 frozen logo fixture');
const PDF_MIME_TYPE = 'application/pdf';

type StoredArchive = ImmutablePdfArchive & {
  body: Buffer;
  customMetadata: PdfArchiveIdentityMetadata & { pdf_sha256: string };
};

export type InMemoryInvoicePdfStorageOptions = {
  mockRenderer?: boolean;
};

function hashBytes(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

function matchesIdentity(
  actual: PdfArchiveIdentityMetadata,
  expected: PdfArchiveIdentityMetadata,
) {
  return (
    actual.tenant_id === expected.tenant_id &&
    actual.invoice_id === expected.invoice_id &&
    actual.snapshot_sha256 === expected.snapshot_sha256 &&
    actual.template_version === expected.template_version
  );
}

function assertPdfHash(archive: StoredArchive) {
  const actualHash = hashBytes(archive.body);
  if (
    actualHash !== archive.sha256 ||
    actualHash !== archive.customMetadata.pdf_sha256
  ) {
    throw new InternalServerErrorException(
      'Immutable PDF archive checksum could not be verified',
    );
  }
}

export function installInMemoryInvoicePdfStorage(
  app: INestApplication,
  options: InMemoryInvoicePdfStorageOptions = {},
) {
  const invoicePdfService = app.select(InvoicesModule).get(InvoicePdfService);
  const dependencies = invoicePdfService as unknown as {
    renderer: InvoicePdfRenderer;
    storage: PdfStorage;
    brandingStorage: DocumentBrandingAssetStorage | undefined;
  };
  const { renderer, storage, brandingStorage } = dependencies;
  if (!brandingStorage) {
    throw new Error(
      'Invoice PDF service is missing document branding asset storage',
    );
  }

  const archives = new Map<string, StoredArchive>();
  const testInvoicePdfBucket =
    process.env.INVOICE_PDF_BUCKET?.trim() || 'test-invoice-pdf';
  process.env.INVOICE_PDF_BUCKET = testInvoicePdfBucket;
  /** Plain and immutable objects of the other PDF kinds (credit note, estimate, job card, ...). */
  const objects = new Map<
    string,
    ImmutablePdfObject & { body: Buffer; contentType: string }
  >();
  let generationCounter = 1;

  if (options.mockRenderer) {
    const fixturePdf = Buffer.from('%PDF-1.4 AUT-345 in-memory fixture');
    renderer.render = () => Promise.resolve(fixturePdf);
  }

  // Only the seed fixture writes the bundled bucket (key demo-workshop-logo.png, generation 1);
  // other keys there fall through to the real implementation.
  // Seed branding (bundled demo logo) must keep resolving to the real bytes,
  // otherwise the frozen snapshot hash mismatches (BRAND_RENDER_INPUT_UNAVAILABLE).
  const readBundledOrRealGeneration =
    brandingStorage.readGeneration.bind(brandingStorage);
  brandingStorage.readGeneration = (bucket, key, generation) => {
    if (bucket === BUNDLED_DEMO_BRANDING_BUCKET) {
      return readBundledOrRealGeneration(bucket, key, generation);
    }
    return Promise.resolve(Buffer.from(TEST_LOGO_BYTES));
  };

  storage.publishImmutablePdf = (input) => {
    const bucket = testInvoicePdfBucket;
    const objectIdentity = `${bucket}:${input.key}`;
    if (archives.has(objectIdentity)) {
      throw Object.assign(new Error('immutable archive already exists'), {
        code: 412,
      });
    }

    const archive: StoredArchive = {
      bucket,
      key: input.key,
      generation: String(generationCounter++),
      sha256: hashBytes(input.body),
      customMetadata: {
        ...input.customMetadata,
        pdf_sha256: hashBytes(input.body),
      },
      body: Buffer.from(input.body),
    };
    archives.set(objectIdentity, archive);
    return Promise.resolve(archive);
  };

  storage.readImmutablePdfByKey = (input) => {
    const objectIdentity = `${input.bucket}:${input.key}`;
    const archive = archives.get(objectIdentity);
    if (!archive) {
      throw new NotFoundException('PDF archive object not found');
    }
    if (!matchesIdentity(archive.customMetadata, input.expectedIdentity)) {
      throw new InternalServerErrorException(
        'Immutable PDF archive identity could not be verified',
      );
    }
    assertPdfHash(archive);
    return Promise.resolve(archive);
  };

  storage.readImmutablePdfGeneration = (input) => {
    const objectIdentity = `${input.bucket}:${input.key}`;
    const archive = archives.get(objectIdentity);
    if (!archive || archive.generation !== input.generation) {
      throw new NotFoundException('PDF archive generation not found');
    }
    if (archive.sha256 !== input.expectedSha256) {
      throw new InternalServerErrorException(
        'Immutable PDF archive checksum could not be verified',
      );
    }
    assertPdfHash(archive);
    return Promise.resolve(archive);
  };

  const storeObject = (input: {
    key: string;
    body: Buffer;
    contentType: string;
    customMetadata?: PdfArchiveObjectMetadata;
  }) => {
    const sha256 = hashBytes(input.body);
    const object = {
      bucket: testInvoicePdfBucket,
      key: input.key,
      generation: String(generationCounter++),
      sha256,
      customMetadata: { ...input.customMetadata, pdf_sha256: sha256 },
      body: Buffer.from(input.body),
      contentType: input.contentType,
    };
    objects.set(`${testInvoicePdfBucket}:${input.key}`, object);
    return object;
  };

  storage.uploadPdf = (input) => {
    storeObject(input);
    return Promise.resolve({
      bucket: testInvoicePdfBucket,
      key: input.key,
      etag: null,
    });
  };

  storage.publishImmutableObject = (input) => {
    if (objects.has(`${testInvoicePdfBucket}:${input.key}`)) {
      throw Object.assign(new Error('immutable archive already exists'), {
        code: 412,
      });
    }
    return Promise.resolve(storeObject(input));
  };

  storage.readImmutableObjectByKey = (input) => {
    const object = objects.get(`${input.bucket}:${input.key}`);
    if (!object) {
      throw new NotFoundException('PDF archive object not found');
    }
    if (!input.validateMetadata(object.customMetadata)) {
      throw new InternalServerErrorException(
        'Immutable PDF archive identity could not be verified',
      );
    }
    return Promise.resolve(object);
  };

  storage.readImmutableObjectGeneration = (input) => {
    const object = objects.get(`${input.bucket}:${input.key}`);
    if (!object || object.generation !== input.generation) {
      throw new NotFoundException('PDF archive generation not found');
    }
    if (
      object.sha256 !== input.expectedSha256 ||
      !input.validateMetadata(object.customMetadata)
    ) {
      throw new InternalServerErrorException(
        'Immutable PDF archive checksum could not be verified',
      );
    }
    return Promise.resolve(object);
  };

  storage.getPdfStream = (input) => {
    const objectIdentity = `${input.bucket ?? process.env.INVOICE_PDF_BUCKET}:${input.key}`;
    const object = objects.get(objectIdentity);
    if (object) {
      return Promise.resolve({
        bucket: object.bucket,
        key: object.key,
        stream: Readable.from([object.body]),
        contentType: object.contentType,
        contentLength: object.body.length,
      });
    }
    const archive = archives.get(objectIdentity);
    if (!archive) {
      throw new NotFoundException('PDF not found in storage');
    }
    return Promise.resolve({
      bucket: archive.bucket,
      key: archive.key,
      stream: Readable.from([archive.body]),
      contentType: PDF_MIME_TYPE,
      contentLength: archive.body.length,
    });
  };

  return { archives, testInvoicePdfBucket };
}
