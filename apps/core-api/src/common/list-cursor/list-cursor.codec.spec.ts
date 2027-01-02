import { describe, expect, it } from 'vitest';
import { LIST_CURSOR_ENDPOINT, LIST_CURSOR_VERSION } from './list-cursor.constants.js';
import {
  decodeListCursor,
  deserializeSortValueFromCursor,
  encodeListCursor,
  parseListCursorParam,
  serializeSortValueForCursor,
  type ListCursorPayload,
} from './list-cursor.codec.js';
import { Prisma } from '@prisma/client';

const tenantId = '11111111-1111-4111-8111-111111111111';
const siteId = '22222222-2222-4222-8222-222222222222';
const rowId = '33333333-3333-4333-8333-333333333333';

function samplePayload(overrides: Partial<ListCursorPayload> = {}): ListCursorPayload {
  return {
    v: LIST_CURSOR_VERSION,
    ep: LIST_CURSOR_ENDPOINT.vehicleStock,
    sort: 'make',
    dir: 'asc',
    fh: 'filter-hash',
    tid: tenantId,
    sid: siteId,
    scopeContextDigest: 'scope-digest',
    sv: 'Audi',
    id: rowId,
    ...overrides,
  };
}

describe('list-cursor.codec', () => {
  it('round-trips a valid payload', () => {
    const encoded = encodeListCursor(samplePayload());
    expect(decodeListCursor(encoded)).toEqual(samplePayload());
  });

  it.each([
    ['not-base64url', '!!!'],
    ['wrong version', encodeListCursor({ ...samplePayload(), v: 0 as typeof LIST_CURSOR_VERSION })],
    ['empty sort', encodeListCursor({ ...samplePayload(), sort: '' })],
    ['bad direction', encodeListCursor({ ...samplePayload(), dir: 'up' as 'asc' })],
    ['empty filter hash', encodeListCursor({ ...samplePayload(), fh: '' })],
    ['bad tenant uuid', encodeListCursor({ ...samplePayload(), tid: 'not-a-uuid' })],
    ['bad row uuid', encodeListCursor({ ...samplePayload(), id: 'bad' })],
    ['invalid sort value', encodeListCursor({ ...samplePayload(), sv: { x: 1 } as unknown as null })],
  ])('rejects %s cursors', (_label, encoded) => {
    expect(decodeListCursor(encoded)).toBeNull();
  });

  it('accepts null and boolean sort values', () => {
    expect(decodeListCursor(encodeListCursor({ ...samplePayload(), sv: null }))?.sv).toBeNull();
    expect(decodeListCursor(encodeListCursor({ ...samplePayload(), sv: true }))?.sv).toBe(true);
  });

  it('round-trips optional secondary sort value sv2 and rejects invalid sv2', () => {
    const withNumber = samplePayload({ sv2: 'RE-2026-0011' });
    expect(decodeListCursor(encodeListCursor(withNumber))).toEqual(withNumber);

    const withNull = samplePayload({ sv2: null });
    expect(decodeListCursor(encodeListCursor(withNull))).toEqual(withNull);

    const invalid = encodeListCursor({ ...samplePayload(), sv2: { x: 1 } as unknown as null });
    expect(decodeListCursor(invalid)).toBeNull();
  });

  it('serializes Prisma Decimal sort values as strings', () => {
    expect(serializeSortValueForCursor(new Prisma.Decimal('12.50'))).toBe('12.5');
    const encoded = encodeListCursor({
      ...samplePayload(),
      sv: serializeSortValueForCursor(new Prisma.Decimal('99.99')),
    });
    expect(decodeListCursor(encoded)?.sv).toBe('99.99');
  });

  it('parseListCursorParam throws when bindings mismatch', () => {
    const encoded = encodeListCursor(samplePayload({ fh: 'other-hash' }));
    expect(() =>
      parseListCursorParam(encoded, {
        endpoint: LIST_CURSOR_ENDPOINT.vehicleStock,
        tenantId,
        siteId,
        filterHash: 'filter-hash',
        sortField: 'make',
        sortDirection: 'asc',
        scopeContextDigest: 'scope-digest',
      }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'LIST_CURSOR_INVALID' }),
      }),
    );
  });

  it('accepts only current-version cursors bound to the verified scope on enforced lists', () => {
    const payload = { ...samplePayload(), scopeContextDigest: 'scope-digest' };
    const context = {
      endpoint: payload.ep,
      tenantId,
      siteId,
      filterHash: payload.fh,
      sortField: payload.sort,
      sortDirection: payload.dir,
      scopeContextDigest: payload.scopeContextDigest,
    };
    const bound = encodeListCursor(payload);
    expect(parseListCursorParam(bound, context)).toMatchObject({
      v: LIST_CURSOR_VERSION,
      scopeContextDigest: context.scopeContextDigest,
    });
    const legacy = Buffer.from(
      JSON.stringify({ ...samplePayload(), v: 1, scopeContextDigest: undefined }),
    ).toString('base64url');
    const preChangeDateCursor = encodeListCursor({
      v: 2 as typeof LIST_CURSOR_VERSION,
      ep: LIST_CURSOR_ENDPOINT.invoices,
      sort: 'date',
      dir: 'desc',
      fh: 'filter-hash',
      tid: tenantId,
      sid: siteId,
      scopeContextDigest: context.scopeContextDigest,
      sv: '2026-01-01T10:00:00.000Z',
      id: rowId,
    });
    for (const [cursor, digest, sortField, sortDirection, endpoint] of [
      [bound, 'different-scope', context.sortField, context.sortDirection, context.endpoint],
      [legacy, context.scopeContextDigest, context.sortField, context.sortDirection, context.endpoint],
      [preChangeDateCursor, context.scopeContextDigest, 'date', 'desc', LIST_CURSOR_ENDPOINT.invoices],
    ] as const) {
      const request = {
        ...context,
        endpoint,
        sortField,
        sortDirection,
        scopeContextDigest: digest,
      };
      expect(() => parseListCursorParam(cursor, request)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({ code: 'LIST_CURSOR_INVALID' }),
        }),
      );
    }
  });

  // Regression: a tampered date sort value reached Prisma as an Invalid Date and failed with a 500.
  it.each([
    ['no milliseconds', '2026-11-13T08:00:00Z'],
    ['microseconds', '2026-11-13T08:00:00.123456Z'],
    ['offset instead of UTC', '2026-11-13T09:00:00.000+01:00'],
    ['impossible date', '2026-02-30T08:00:00.000Z'],
    ['not a date', 'yesterday'],
  ])('rejects a date sort value with %s as LIST_CURSOR_INVALID', (_label, value) => {
    expect(() => deserializeSortValueFromCursor(value, 'date')).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'LIST_CURSOR_INVALID' }),
      }),
    );
  });

  it('round-trips a millisecond UTC date sort value exactly', () => {
    const date = new Date('2026-11-13T08:00:00.120Z');
    const serialized = serializeSortValueForCursor(date);
    expect(serialized).toBe('2026-11-13T08:00:00.120Z');
    expect(deserializeSortValueFromCursor(serialized, 'date')).toEqual(date);
  });
});
