import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import {
  DOCUMENT_BRAND_PRINTED_FOOTER_MAX_CODE_POINTS,
  validateDocumentBrandTheme,
} from '../document-branding/theme-v1.js';
import type { TypstBlock, TypstSnapshot } from './typst-document.types.js';
import { TypstRenderError } from './typst-render.error.js';

export type { TypstSnapshot } from './typst-document.types.js';

/** A collective invoice: 5,000 lines, 500 headings and some spare. */
const MAX_ROWS = 6000;
const MAX_BLOCKS = 500;
const MAX_DEPTH = 5;
const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGES_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 4000;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const JPEG_SIGNATURE = Buffer.from('ffd8ff', 'hex');
const IMAGE_NAME = /^[a-z0-9-]{1,40}\.(png|jpg|svg)$/;

const text = (max: number) => z.string().max(max);
const short = text(300);
const long = text(20_000);
const align = z.enum(['left', 'center', 'right']).optional();
const millimetres = z.number().positive().max(300);
const field = z.strictObject({ label: short, value: long });
const imageName = z.string().regex(IMAGE_NAME);

const blockSchema: z.ZodType<TypstBlock> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('title'),
      text: short,
      aside: short.optional(),
    }),
    z.strictObject({ type: z.literal('section'), text: short }),
    z.strictObject({
      type: z.literal('text'),
      text: long,
      style: z.enum(['normal', 'strong', 'muted', 'small', 'mono']).optional(),
      align,
    }),
    z.strictObject({
      type: z.literal('fields'),
      rows: z.array(field).max(MAX_BLOCKS),
      align,
      label_width_mm: millimetres.optional(),
    }),
    z.strictObject({
      type: z.literal('columns'),
      columns: z.array(z.array(blockSchema).max(MAX_BLOCKS)).min(1).max(4),
      widths: z.array(z.number().positive().max(100)).max(4).optional(),
    }),
    z.strictObject({
      type: z.literal('table'),
      columns: z
        .array(
          z.strictObject({
            label: short,
            width_mm: millimetres.nullable(),
            align: z.enum(['left', 'center', 'right']),
            kind: z.enum(['text', 'checkbox']).optional(),
          }),
        )
        .min(1)
        .max(10),
      rows: z
        .array(
          z.strictObject({
            cells: z.array(long).max(10),
            style: z.enum(['normal', 'muted', 'strong', 'group']).optional(),
          }),
        )
        .max(MAX_ROWS),
    }),
    z.strictObject({
      type: z.literal('totals'),
      rows: z
        .array(field.extend({ strong: z.boolean().optional() }))
        .max(MAX_BLOCKS),
    }),
    z.strictObject({
      type: z.literal('box'),
      blocks: z.array(blockSchema).max(MAX_BLOCKS),
    }),
    z.strictObject({
      type: z.literal('keep'),
      blocks: z.array(blockSchema).max(MAX_BLOCKS),
    }),
    z.strictObject({
      type: z.literal('barcode'),
      value: text(80),
      bars: z
        .array(z.tuple([z.number().min(0), z.number().positive()]))
        .max(2000),
      modules: z.number().positive().max(4000),
      width_mm: millimetres,
      align,
    }),
    z.strictObject({
      type: z.literal('image'),
      name: imageName,
      width_mm: millimetres,
      height_mm: millimetres,
      align,
    }),
    z.strictObject({
      type: z.literal('signature'),
      image: imageName.nullable(),
      caption: short,
    }),
    z.strictObject({
      type: z.literal('checklist'),
      items: z
        // A label can be a whole task title, which nothing limits to a short line.
        .array(z.strictObject({ label: long, checked: z.boolean() }))
        .max(MAX_BLOCKS),
    }),
    z.strictObject({ type: z.literal('gap'), mm: millimetres }),
    z.strictObject({ type: z.literal('rule') }),
    z.strictObject({ type: z.literal('pagebreak') }),
  ]),
);

const snapshotSchema = z.strictObject({
  schema_version: z.literal(2),
  tenant_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  locale: z.enum(['de', 'en']),
  title: text(120),
  issued_on: z.iso.date(),
  page: z.literal('receipt-80').optional(),
  footer: z.strictObject({ label: short, page_numbers: z.boolean() }),
  watermark: text(40).nullable(),
  branding: z.strictObject({
    preset_id: z.literal('standard-v1'),
    font_id: z.literal('acp-sans-v1'),
    letterhead: z.boolean(),
    tokens: z.strictObject({
      primary_color: z.string(),
      secondary_color: z.string(),
      header_band: z.enum(['none', 'primary', 'secondary']),
      footer_band: z.enum(['none', 'primary', 'secondary']),
      header_text: z.string(),
      footer_text: z.string(),
    }),
    logo: z
      .strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/) })
      .nullable(),
  }),
  blocks: z.array(blockSchema).max(MAX_BLOCKS),
});

export type TypstSnapshotInput = {
  tenantId: string;
  snapshot: unknown;
  logoPng?: Buffer;
  /** Pictures referenced by `image` and `signature` blocks, keyed by file name. */
  images?: Record<string, Buffer>;
  /**
   * Prints a visible substitute for characters no font covers instead of refusing them. Only for
   * documents whose text is already frozen and that nobody can correct any more.
   */
  substituteUnsupported?: boolean;
};

/** U+FFFD, the replacement character: covered by the bundled fonts. */
const REPLACEMENT = '\uFFFD';

function invalid(detail: string): never {
  throw new TypstRenderError('INVALID_SNAPSHOT', detail);
}

/** Typographic look-alikes the bundled font lacks, mapped to covered characters. */
const SUBSTITUTES: [RegExp, string][] = [
  [/\r\n?/g, '\n'],
  [/\t/g, ' '],
  [/[\u2028\u2029]/g, '\n'],
  [/\u202f/g, '\u00a0'],
  [/[\u2010\u2011]/g, '-'],
  [/\u00ad/g, ''],
];

/** Line breaks become `\n`, tabs a space; other control characters and unknown glyphs are rejected. */
function normalizeText(
  value: string,
  ranges: [number, number][],
  substitute: boolean,
): string {
  const normalized = SUBSTITUTES.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    value,
  ).normalize('NFC');
  let result = '';
  for (const character of normalized) {
    const codePoint = character.codePointAt(0) ?? 0;
    const invisible = character !== '\n' && /[\p{Cc}\p{Cf}]/u.test(character);
    const covered =
      character === '\n' ||
      (!invisible &&
        ranges.some(([from, to]) => codePoint >= from && codePoint <= to));
    if (covered) {
      result += character;
    } else if (!substitute) {
      throw new TypstRenderError(
        'INVALID_SNAPSHOT',
        'unsupported character',
        character,
      );
    } else if (!invisible && !/\p{Variation_Selector}/u.test(character)) {
      result += REPLACEMENT;
    }
  }
  return result;
}

function normalizeStrings(
  value: unknown,
  ranges: [number, number][],
  substitute = false,
): unknown {
  if (typeof value === 'string') {
    return normalizeText(value, ranges, substitute);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => normalizeStrings(entry, ranges, substitute));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        normalizeStrings(entry, ranges, substitute),
      ]),
    );
  }
  return value;
}

let bundledRanges: [number, number][] | undefined;

function bundledGlyphRanges(): [number, number][] {
  bundledRanges ??= (
    JSON.parse(
      readFileSync(
        new URL('./assets/asset-manifest.json', import.meta.url),
        'utf8',
      ),
    ) as { glyph_ranges: [number, number][] }
  ).glyph_ranges;
  return bundledRanges;
}

/**
 * Throws the renderer's 422 when a string holds a character no bundled font covers. For the
 * moments before text is frozen, so that it never reaches a PDF that can then not be created.
 */
export function assertPdfRenderableText(value: unknown): void {
  normalizeStrings(value, bundledGlyphRanges());
}

/** Applies the same colour, contrast, band and decorative text rules as the branding settings. */
function validateTokens(tokens: TypstSnapshot['branding']['tokens']) {
  try {
    const theme = validateDocumentBrandTheme(
      {
        schemaVersion: 1,
        presetId: 'standard-v1',
        fontId: 'acp-sans-v1',
        logoAssetId: null,
        primaryColor: tokens.primary_color,
        secondaryColor: tokens.secondary_color,
        headerBand: tokens.header_band,
        footerBand: tokens.footer_band,
        headerText: tokens.header_text,
        footerText: tokens.footer_text,
      },
      DOCUMENT_BRAND_PRINTED_FOOTER_MAX_CODE_POINTS,
    );
    return {
      primary_color: theme.primaryColor,
      secondary_color: theme.secondaryColor,
      header_band: theme.headerBand,
      footer_band: theme.footerBand,
      header_text: theme.headerText,
      footer_text: theme.footerText,
    };
  } catch {
    return invalid('branding tokens');
  }
}

function isAcceptedPng(image: Buffer, maxBytes: number): boolean {
  return (
    image.length >= 24 &&
    image.length <= maxBytes &&
    image.subarray(0, 8).equals(PNG_SIGNATURE) &&
    Math.max(image.readUInt32BE(16), image.readUInt32BE(20)) <= MAX_IMAGE_PIXELS
  );
}

function validateLogo(expected: string | null, logo: Buffer | undefined) {
  if (expected === null) {
    if (logo) invalid('unexpected logo');
    return;
  }
  const matches =
    logo &&
    isAcceptedPng(logo, MAX_LOGO_BYTES) &&
    createHash('sha256').update(logo).digest('hex') === expected;
  if (!matches) invalid('logo does not match the snapshot');
}

function isAcceptedImage(name: string, image: Buffer): boolean {
  if (!IMAGE_NAME.test(name) || name === 'logo.png') return false;
  if (image.length > MAX_IMAGE_BYTES) return false;
  if (name.endsWith('.png')) return isAcceptedPng(image, MAX_IMAGE_BYTES);
  if (name.endsWith('.jpg')) return image.subarray(0, 3).equals(JPEG_SIGNATURE);
  // SVG only ever comes from ACP's own drawings; no external references or scripts.
  return !/<script|<image|href=|<!ENTITY/i.test(image.toString('utf8'));
}

/** Names of the pictures the blocks ask for; also bounds the nesting depth. */
function referencedImages(blocks: TypstBlock[], depth = 1): string[] {
  if (depth > MAX_DEPTH) invalid('blocks nested too deeply');
  return blocks.flatMap((block) => {
    if (block.type === 'image') return [block.name];
    if (block.type === 'signature') return block.image ? [block.image] : [];
    if (block.type === 'columns') {
      return block.columns.flatMap((column) =>
        referencedImages(column, depth + 1),
      );
    }
    if (block.type === 'box' || block.type === 'keep') {
      return referencedImages(block.blocks, depth + 1);
    }
    return [];
  });
}

function validateImages(blocks: TypstBlock[], images: Record<string, Buffer>) {
  const referenced = new Set(referencedImages(blocks));
  const supplied = Object.entries(images);
  const total = supplied.reduce((sum, [, image]) => sum + image.length, 0);
  const complete =
    supplied.length === referenced.size &&
    total <= MAX_IMAGES_BYTES &&
    supplied.every(
      ([name, image]) => referenced.has(name) && isAcceptedImage(name, image),
    );
  if (!complete) invalid('pictures do not match the snapshot');
}

/**
 * The only way data reaches a template. `tenantId` comes from the caller's ownership
 * check; a snapshot or logo belonging to anyone else does not pass.
 */
export function validateTypstSnapshot(
  input: TypstSnapshotInput,
  glyphRanges: [number, number][],
): TypstSnapshot {
  const parsed = snapshotSchema.safeParse(input.snapshot);
  if (!parsed.success) invalid('schema');
  if (parsed.data.tenant_id !== input.tenantId) {
    throw new TypstRenderError('TENANT_MISMATCH', 'snapshot owner differs');
  }
  validateLogo(parsed.data.branding.logo?.sha256 ?? null, input.logoPng);
  validateImages(parsed.data.blocks, input.images ?? {});
  const tokens = validateTokens(parsed.data.branding.tokens);
  const snapshot = normalizeStrings(
    { ...parsed.data, branding: { ...parsed.data.branding, tokens } },
    glyphRanges,
    input.substituteUnsupported,
  ) as TypstSnapshot;
  if (Buffer.byteLength(JSON.stringify(snapshot)) > MAX_SNAPSHOT_BYTES) {
    invalid('snapshot too large');
  }
  return snapshot;
}

/**
 * Throws the renderer's 422 when a document breaks a limit of the template, for example the number
 * of rows. For the moment before a document is frozen; characters no font covers pass.
 */
export function assertPdfRenderableSnapshot(
  tenantId: string,
  snapshot: TypstSnapshot,
): void {
  validateTypstSnapshot(
    { tenantId, snapshot, substituteUnsupported: true },
    bundledGlyphRanges(),
  );
}
