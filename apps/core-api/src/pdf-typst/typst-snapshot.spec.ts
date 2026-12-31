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

const textBlock = (text: string) => ({ type: 'text', text }) as const;

describe('validateTypstSnapshot', () => {
  it('accepts a complete snapshot and normalizes line breaks, tabs and look-alikes', () => {
    const [block] = validate(
      buildSnapshot({
        blocks: [textBlock('a\r\nb\tc\u202fd\u2011e\u00adf\u2028g')],
      }),
    ).blocks;

    expect(block).toEqual({ type: 'text', text: 'a\nb c\u00a0d-ef\ng' });
  });

  it.each([
    ['an unknown field', { logo_path: '../other-tenant/logo.png' }],
    ['a path as tenant id', { tenant_id: '../tenant-b' }],
    ['the previous schema version', { schema_version: 1 }],
    ['an unknown block', { blocks: [{ type: 'raw', text: '#panic()' }] }],
    [
      'an unknown block field',
      { blocks: [{ ...textBlock('x'), eval: true }] },
    ],
    [
      'a path as picture name',
      {
        blocks: [{ type: 'signature', image: '../x.png', caption: 'Kunde' }],
      },
    ],
    ['an impossible date', { issued_on: '2026-02-30' }],
    ['a control character', { blocks: [textBlock('a\u0000b')] }],
    ['a bidi override', { blocks: [textBlock('a\u202eb')] }],
    ['a glyph the font lacks', { blocks: [textBlock('漢')] }],
  ])('rejects %s', (_label, overrides) => {
    expect(() => validate({ ...buildSnapshot(), ...overrides })).toThrow(
      'INVALID_SNAPSHOT',
    );
  });

  it.each([
    ['a referenced picture that is missing', {}],
    ['a picture nothing refers to', { 'a.png': logoPng, 'b.png': logoPng }],
    ['bytes that are no PNG', { 'a.png': Buffer.from('not a png at all, sorry') }],
  ])('rejects %s', (_label, images) => {
    const snapshot = buildSnapshot({
      blocks: [{ type: 'signature', image: 'a.png', caption: 'Kunde' }],
    });

    expect(() =>
      validateTypstSnapshot(
        { tenantId: 'tenant-a', snapshot, logoPng, images },
        glyphRanges,
      ),
    ).toThrow('INVALID_SNAPSHOT');
  });

  it('takes the 6,000 rows of a large collective invoice, but no more', () => {
    const rows = (length: number) =>
      buildSnapshot({
        blocks: [
          {
            type: 'table',
            columns: [{ label: 'A', width_mm: null, align: 'left' }],
            rows: Array.from({ length }, () => ({
              cells: ['x'],
              style: 'group' as const,
            })),
          },
        ],
      });

    expect(validate(rows(6000)).blocks).toHaveLength(1);
    expect(() => validate(rows(6001))).toThrow('INVALID_SNAPSHOT');
  });

  it('rejects an SVG picture that reaches outside itself', () => {
    const snapshot = buildSnapshot({
      blocks: [
        { type: 'image', name: 'a.svg', width_mm: 10, height_mm: 10 },
      ],
    });
    const images = {
      'a.svg': Buffer.from('<svg><image href="file:///etc/passwd"/></svg>'),
    };

    expect(() =>
      validateTypstSnapshot(
        { tenantId: 'tenant-a', snapshot, logoPng, images },
        glyphRanges,
      ),
    ).toThrow('INVALID_SNAPSHOT');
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
