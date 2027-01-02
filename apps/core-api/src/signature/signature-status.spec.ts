import { describe, expect, it } from 'vitest';
import {
  dispatchBackoffSeconds,
  dispatchExhausted,
  observationKey,
  trustedSignedAt,
  canonicalFolderId,
} from './signature-status.js';
import { makeObservation } from './signature.spec.support.js';

describe('observationKey', () => {
  it('is stable for an unchanged snapshot and changes with status, version or signing time', () => {
    const base = makeObservation();
    expect(observationKey(base)).toBe(observationKey(makeObservation()));
    expect(observationKey(base)).not.toBe(
      observationKey(makeObservation({ status: 'PARTIALLY_SIGNED' })),
    );
    expect(observationKey(base)).not.toBe(
      observationKey(
        makeObservation({ version: { id: 'v2', number: 2, time: 't' } }),
      ),
    );
    const later = makeObservation();
    later.signingDetails[0].clientTime = '2026-12-18T10:06:00.000Z';
    expect(observationKey(base)).not.toBe(observationKey(later));
  });

  it('ignores the folder id case', () => {
    expect(observationKey(makeObservation({ folderId: 'ABC' }))).toBe(
      observationKey(makeObservation({ folderId: 'abc' })),
    );
  });
});

describe('trustedSignedAt', () => {
  const sentAt = new Date('2026-12-18T10:00:00.000Z');
  const observedAt = new Date('2026-12-18T10:10:00.000Z');

  it('tablet: uses the client time inside [sent_at, signed_observed_at]', () => {
    const result = trustedSignedAt({
      channel: 'TABLET',
      rawClientTime: '2026-12-18T10:05:00.000Z',
      sentAt,
      observedAt,
    });
    expect(result.signedAt.toISOString()).toBe('2026-12-18T10:05:00.000Z');
    expect(result.clamped).toBe(false);
  });

  it('tablet: clamps a client time before sent_at or after the observation', () => {
    const early = trustedSignedAt({
      channel: 'TABLET',
      rawClientTime: '2026-12-17T10:00:00.000Z',
      sentAt,
      observedAt,
    });
    expect(early.signedAt).toEqual(sentAt);
    expect(early.clamped).toBe(true);
    expect(early.clientTime?.toISOString()).toBe('2026-12-17T10:00:00.000Z');
    const late = trustedSignedAt({
      channel: 'TABLET',
      rawClientTime: '2027-01-01T00:00:00.000Z',
      sentAt,
      observedAt,
    });
    expect(late.signedAt).toEqual(observedAt);
    expect(late.clamped).toBe(true);
  });

  it.each(['LINK_EMAIL', 'LINK_HANDOUT'] as const)(
    '%s: the observation time decides, even for a client time before sent_at',
    (channel) => {
      const result = trustedSignedAt({
        channel,
        rawClientTime: '2026-12-17T10:00:00.000Z',
        sentAt,
        observedAt,
      });
      expect(result.signedAt).toEqual(observedAt);
      expect(result.clientTime?.toISOString()).toBe('2026-12-17T10:00:00.000Z');
    },
  );

  it('falls back to the observation time without a usable client time', () => {
    expect(
      trustedSignedAt({
        channel: 'TABLET',
        rawClientTime: 'not a date',
        sentAt,
        observedAt,
      }).signedAt,
    ).toEqual(observedAt);
  });
});

describe('dispatch backoff', () => {
  it('doubles from 30 s up to 10 min', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(dispatchBackoffSeconds)).toEqual([
      30, 60, 120, 240, 480, 600, 600,
    ]);
  });

  it('is exhausted after 8 attempts or 24 h', () => {
    const createdAt = new Date('2026-12-18T00:00:00.000Z');
    const now = new Date('2026-12-18T01:00:00.000Z');
    expect(dispatchExhausted({ attempts: 7, createdAt, now })).toBe(false);
    expect(dispatchExhausted({ attempts: 8, createdAt, now })).toBe(true);
    expect(
      dispatchExhausted({
        attempts: 1,
        createdAt,
        now: new Date('2026-12-19T00:00:00.000Z'),
      }),
    ).toBe(true);
  });
});

describe('canonicalFolderId', () => {
  it('is the lower-case UUID without a prefix', () => {
    expect(canonicalFolderId('0B9F7A1E-3C52-4D1E-8A64-1F2F6F0C9A11')).toBe(
      '0b9f7a1e-3c52-4d1e-8a64-1f2f6f0c9a11',
    );
  });
});
