import { readFileSync } from 'node:fs';
import { buildSnapshot, logoPng } from './typst-pdf.spec.support.js';
import { validateTypstSnapshot } from './typst-snapshot.js';

const { glyph_ranges: glyphRanges } = JSON.parse(
  readFileSync(
    new URL('./assets/asset-manifest.json', import.meta.url),
    'utf8',
  ),
) as { glyph_ranges: [number, number][] };

const validate = (snapshot: unknown, logo: Buffer | undefined = logoPng) =>
  validateTypstSnapshot(
    { tenantId: 'tenant-a', snapshot, logoPng: logo },
    glyphRanges,
  );

const item = { description: 'x', quantity: '1', unit_price: '1', total: '1' };

describe('validateTypstSnapshot', () => {
  it('accepts a complete snapshot and normalizes line breaks and tabs', () => {
    expect(validate(buildSnapshot({ notes: 'a\r\nb\tc' })).notes).toBe(
      'a\nb c',
    );
  });

  it.each([
    ['an unknown field', { logo_path: '../other-tenant/logo.png' }],
    ['a path as tenant id', { tenant_id: '../tenant-b' }],
    ['a numeric expression', { items: [{ ...item, quantity: '1+1' }] }],
    ['too many items', { items: Array.from({ length: 1001 }, () => item) }],
    ['an impossible date', { issued_on: '2026-02-30' }],
    ['a control character', { notes: 'a\u0000b' }],
    ['a bidi override', { notes: 'a‮b' }],
    ['a glyph the font lacks', { notes: '漢' }],
  ])('rejects %s', (_label, overrides) => {
    expect(() => validate({ ...buildSnapshot(), ...overrides })).toThrow(
      'INVALID_SNAPSHOT',
    );
  });

  it('rejects brand tokens the settings would reject', () => {
    const snapshot = buildSnapshot();
    snapshot.branding.tokens.primary_color = '#FFFFFF';

    expect(() => validate(snapshot)).toThrow('INVALID_SNAPSHOT');
  });

  it.each([
    ['other bytes', Buffer.concat([logoPng, Buffer.from('x')])],
    ['a missing file', undefined],
  ])('rejects a logo with %s', (_label, logo) => {
    expect(() =>
      validateTypstSnapshot(
        { tenantId: 'tenant-a', snapshot: buildSnapshot(), logoPng: logo },
        glyphRanges,
      ),
    ).toThrow('INVALID_SNAPSHOT');
  });
});
