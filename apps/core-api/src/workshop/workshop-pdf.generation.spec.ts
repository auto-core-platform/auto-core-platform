import { describe, expect, it } from 'vitest';
import { readCachedWorkshopPdfMetadata } from './workshop-pdf.generation.js';

describe('readCachedWorkshopPdfMetadata', () => {
  const generatedAt = new Date('2026-04-01T12:00:00.000Z');
  const freshUpdatedAt = new Date('2026-04-01T11:59:00.000Z');
  const staleUpdatedAt = new Date('2026-04-01T12:05:00.000Z');

  it('returns null if pdf_storage_key is missing', () => {
    expect(
      readCachedWorkshopPdfMetadata({
        pdf_storage_bucket: 'bucket',
        pdf_storage_key: null,
        pdf_generated_at: generatedAt,
        updatedAt: freshUpdatedAt,
      }),
    ).toBeNull();
  });

  it('returns null if pdf_storage_bucket is missing', () => {
    expect(
      readCachedWorkshopPdfMetadata({
        pdf_storage_bucket: null,
        pdf_storage_key: 'key.pdf',
        pdf_generated_at: generatedAt,
        updatedAt: freshUpdatedAt,
      }),
    ).toBeNull();
  });

  it('returns null if pdf_generated_at is missing', () => {
    expect(
      readCachedWorkshopPdfMetadata({
        pdf_storage_bucket: 'bucket',
        pdf_storage_key: 'key.pdf',
        pdf_generated_at: null,
        updatedAt: freshUpdatedAt,
      }),
    ).toBeNull();
  });

  it('returns null if the order was updated significantly after generation', () => {
    expect(
      readCachedWorkshopPdfMetadata({
        pdf_storage_bucket: 'bucket',
        pdf_storage_key: 'key.pdf',
        pdf_generated_at: generatedAt,
        updatedAt: staleUpdatedAt,
      }),
    ).toBeNull();
  });

  it('returns cached metadata if order was updated before generation', () => {
    expect(
      readCachedWorkshopPdfMetadata({
        pdf_storage_bucket: 'bucket',
        pdf_storage_key: 'workshop-orders/123.pdf',
        pdf_generated_at: generatedAt,
        updatedAt: freshUpdatedAt,
      }),
    ).toEqual({
      bucket: 'bucket',
      key: 'workshop-orders/123.pdf',
      generatedAt,
    });
  });

  it('returns cached metadata if order update is within the 2-second grace period', () => {
    const slightlyLaterUpdatedAt = new Date(generatedAt.getTime() + 1000);
    expect(
      readCachedWorkshopPdfMetadata({
        pdf_storage_bucket: 'bucket',
        pdf_storage_key: 'workshop-orders/123.pdf',
        pdf_generated_at: generatedAt,
        updatedAt: slightlyLaterUpdatedAt,
      }),
    ).toEqual({
      bucket: 'bucket',
      key: 'workshop-orders/123.pdf',
      generatedAt,
    });
  });

  it('returns null when a completed check-in was recorded after the cached PDF', () => {
    expect(
      readCachedWorkshopPdfMetadata(
        {
          pdf_storage_bucket: 'bucket',
          pdf_storage_key: 'workshop-orders/123.pdf',
          pdf_generated_at: generatedAt,
          updatedAt: freshUpdatedAt,
          pdf_render_input: {
            schema_version: 2,
            check_in_content_sha256: null,
          },
        },
        {
          checkInContentSha256: 'a'.repeat(64),
          checkInCompletedAt: new Date('2026-04-01T12:30:00.000Z'),
        },
      ),
    ).toBeNull();
  });

  it.each([
    [
      'the same name',
      { service_advisor_name: 'Eva Berger' },
      'Eva Berger',
      true,
    ],
    [
      'another name',
      { service_advisor_name: 'Eva Berger' },
      'Eva Huber',
      false,
    ],
    ['the switch off', { service_advisor_name: 'Eva Berger' }, null, false],
    ['the switch on', { service_advisor_name: null }, 'Eva Berger', false],
    ['an old PDF without the key', {}, null, true],
  ])(
    'AUT-4906: compares the printed service advisor (%s)',
    (_case, stored, serviceAdvisorName, isCached) => {
      const cached = readCachedWorkshopPdfMetadata(
        {
          pdf_storage_bucket: 'bucket',
          pdf_storage_key: 'workshop-orders/123.pdf',
          pdf_generated_at: generatedAt,
          updatedAt: freshUpdatedAt,
          pdf_render_input: {
            schema_version: 2,
            check_in_content_sha256: null,
            ...stored,
          },
        },
        {
          checkInContentSha256: null,
          checkInCompletedAt: null,
          serviceAdvisorName,
        },
      );

      expect(cached !== null).toBe(isCached);
    },
  );

  it('returns null when the stored render input check-in hash does not match', () => {
    expect(
      readCachedWorkshopPdfMetadata(
        {
          pdf_storage_bucket: 'bucket',
          pdf_storage_key: 'workshop-orders/123.pdf',
          pdf_generated_at: generatedAt,
          updatedAt: freshUpdatedAt,
          pdf_render_input: {
            schema_version: 2,
            check_in_content_sha256: 'old-hash',
          },
        },
        {
          checkInContentSha256: 'new-hash',
          checkInCompletedAt: new Date('2026-04-01T11:00:00.000Z'),
        },
      ),
    ).toBeNull();
  });
});
