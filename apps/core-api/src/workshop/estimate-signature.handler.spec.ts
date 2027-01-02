import { describe, expect, it, vi } from 'vitest';
import { InternalServerErrorException } from '@nestjs/common';
import type { SignatureRequest } from '@prisma/client';
import { EstimateSignatureHandler } from './estimate-signature.handler.js';

const REQUEST = {
  id: 'req-1',
  tenant_id: 'tenant-1',
  kind: 'WORKSHOP_ESTIMATE',
  workshop_estimate_version_id: 'version-1',
} as SignatureRequest;

const ARCHIVE = {
  pdf_storage_bucket: 'bucket',
  pdf_storage_key: 'key',
  pdf_archive_generation: '1',
  pdf_sha256: 'a'.repeat(64),
  pdf_generated_at: new Date('2026-12-01T10:00:00Z'),
  pdf_generation_error: null,
  customer_questions: [],
};

function create(version: Record<string, unknown> | null) {
  const findFirst = vi.fn().mockResolvedValue(version);
  const readImmutableObjectGeneration = vi.fn();
  const register = vi.fn();
  const handler = new EstimateSignatureHandler(
    { workshopEstimateVersion: { findFirst } } as never,
    { readImmutableObjectGeneration } as never,
    {} as never,
    {} as never,
    { register } as never,
  );
  return { handler, findFirst, readImmutableObjectGeneration, register };
}

const sentVersion = (extra: Record<string, unknown> = {}) => ({
  id: 'version-1',
  status: 'SENT',
  valid_until: null,
  snapshot: {
    document: { title: 'KV', version: 1, issued_at: '2026-12-01T10:00:00Z' },
    seller: {
      name: 'Seller',
      address_street: '',
      address_zip: '',
      address_city: '',
    },
    customer: { first_name: 'A', last_name: 'B' },
    order: { order_number: 'WO-1' },
  },
  estimate: { estimate_number: 'KV-1' },
  ...ARCHIVE,
  ...extra,
});

describe('EstimateSignatureHandler (AUT-2733)', () => {
  it('registers itself with the registry', () => {
    const { handler, register } = create(null);

    handler.onModuleInit();

    expect(register).toHaveBeenCalledWith(handler);
  });

  describe('buildDocument', () => {
    it('fails for a missing version', async () => {
      const { handler } = create(null);

      await expect(handler.buildDocument(REQUEST)).resolves.toEqual({
        state: 'FAILED',
        errorCode: 'ESTIMATE_NOT_FOUND',
      });
    });

    it('fails for a version that is no longer SENT', async () => {
      const { handler } = create(sentVersion({ status: 'EXPIRED' }));

      await expect(handler.buildDocument(REQUEST)).resolves.toEqual({
        state: 'FAILED',
        errorCode: 'ESTIMATE_NOT_OPEN',
      });
    });

    it('waits while the PDF is not archived yet', async () => {
      const { handler } = create(
        sentVersion({ pdf_generated_at: null, pdf_sha256: null }),
      );

      await expect(handler.buildDocument(REQUEST)).resolves.toEqual({
        state: 'NOT_READY',
      });
    });

    it('fails when the PDF render failed', async () => {
      const { handler } = create(
        sentVersion({
          pdf_generated_at: null,
          pdf_sha256: null,
          pdf_generation_error: 'render failed',
        }),
      );

      await expect(handler.buildDocument(REQUEST)).resolves.toEqual({
        state: 'FAILED',
        errorCode: 'ESTIMATE_PDF_FAILED',
      });
    });

    it('reads the archive with its hash pinned and returns the folder', async () => {
      const { handler, readImmutableObjectGeneration } = create(sentVersion());
      readImmutableObjectGeneration.mockResolvedValue({
        body: Buffer.from('%PDF-1.4 x'),
      });

      const build = await handler.buildDocument(REQUEST);

      expect(readImmutableObjectGeneration).toHaveBeenCalledWith(
        expect.objectContaining({
          generation: '1',
          expectedSha256: 'a'.repeat(64),
        }),
      );
      expect(build).toMatchObject({
        state: 'READY',
        payload: { referenceId: 'KV-1-v1' },
      });
    });

    it('fails with DOCUMENT_HASH_MISMATCH when the archive does not verify', async () => {
      const { handler, readImmutableObjectGeneration } = create(sentVersion());
      readImmutableObjectGeneration.mockRejectedValue(
        new InternalServerErrorException(
          'Immutable PDF archive checksum metadata could not be verified',
        ),
      );

      await expect(handler.buildDocument(REQUEST)).resolves.toEqual({
        state: 'FAILED',
        errorCode: 'DOCUMENT_HASH_MISMATCH',
      });
    });

    it('rethrows a storage outage so the dispatch retries', async () => {
      const { handler, readImmutableObjectGeneration } = create(sentVersion());
      readImmutableObjectGeneration.mockRejectedValue(
        new Error('storage down'),
      );

      await expect(handler.buildDocument(REQUEST)).rejects.toThrow(
        'storage down',
      );
    });
  });

  describe('afterRefresh', () => {
    const now = new Date('2026-12-10T10:00:00Z');

    it('cancels an unsigned folder of a version past valid_until', async () => {
      const { handler } = create({ valid_until: new Date(now.getTime() - 1) });

      await expect(handler.afterRefresh(REQUEST, now)).resolves.toEqual({
        action: 'CANCEL',
        reason: 'ESTIMATE_EXPIRED',
      });
    });

    it('keeps a request whose version is still valid', async () => {
      const { handler } = create({ valid_until: new Date(now.getTime() + 1) });

      await expect(handler.afterRefresh(REQUEST, now)).resolves.toEqual({
        action: 'KEEP',
      });
    });
  });
});
