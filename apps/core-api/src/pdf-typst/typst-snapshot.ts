import { createHash } from 'node:crypto';
import { z } from 'zod';
import { validateDocumentBrandTheme } from '../document-branding/theme-v1.js';
import { TypstRenderError } from './typst-render.error.js';

const MAX_ITEMS = 1000;
const MAX_SNAPSHOT_BYTES = 1024 * 1024;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_LOGO_PIXELS = 4000;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

const text = (max: number) => z.string().max(max);
const decimal = z.string().regex(/^-?\d{1,12}(\.\d{1,4})?$/);

const snapshotSchema = z.strictObject({
  schema_version: z.literal(1),
  tenant_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  locale: z.enum(['de', 'en']),
  title: text(120),
  document_number: text(64),
  issued_on: z.iso.date(),
  recipient: z.array(text(200)).max(8),
  items: z
    .array(
      z.strictObject({
        description: text(2000),
        quantity: decimal,
        unit_price: decimal,
        total: decimal,
      }),
    )
    .max(MAX_ITEMS),
  notes: text(4000),
  branding: z.strictObject({
    preset_id: z.literal('standard-v1'),
    font_id: z.literal('acp-sans-v1'),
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
});

export type TypstSnapshot = z.infer<typeof snapshotSchema>;

function invalid(detail: string): never {
  throw new TypstRenderError('INVALID_SNAPSHOT', detail);
}

/** Line breaks become `\n`, tabs a space; other control characters and unknown glyphs are rejected. */
function normalizeText(value: string, ranges: [number, number][]): string {
  const normalized = value
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .normalize('NFC');
  for (const character of normalized) {
    const codePoint = character.codePointAt(0) ?? 0;
    const covered =
      character === '\n' ||
      (!/[\p{Cc}\p{Cf}]/u.test(character) &&
        ranges.some(([from, to]) => codePoint >= from && codePoint <= to));
    if (!covered) invalid('unsupported character');
  }
  return normalized;
}

function normalizeStrings(value: unknown, ranges: [number, number][]): unknown {
  if (typeof value === 'string') return normalizeText(value, ranges);
  if (Array.isArray(value)) {
    return value.map((entry) => normalizeStrings(entry, ranges));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        normalizeStrings(entry, ranges),
      ]),
    );
  }
  return value;
}

/** Applies the same colour, contrast, band and decorative text rules as the branding settings. */
function validateTokens(tokens: TypstSnapshot['branding']['tokens']) {
  try {
    const theme = validateDocumentBrandTheme({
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
    });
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

function isAcceptedPng(logo: Buffer): boolean {
  return (
    logo.length >= 24 &&
    logo.length <= MAX_LOGO_BYTES &&
    logo.subarray(0, 8).equals(PNG_SIGNATURE) &&
    Math.max(logo.readUInt32BE(16), logo.readUInt32BE(20)) <= MAX_LOGO_PIXELS
  );
}

function validateLogo(expected: string | null, logo: Buffer | undefined) {
  if (expected === null) {
    if (logo) invalid('unexpected logo');
    return;
  }
  const matches =
    logo &&
    isAcceptedPng(logo) &&
    createHash('sha256').update(logo).digest('hex') === expected;
  if (!matches) invalid('logo does not match the snapshot');
}

/**
 * The only way data reaches a template. `tenantId` comes from the caller's ownership
 * check; a snapshot or logo belonging to anyone else does not pass.
 */
export function validateTypstSnapshot(
  input: {
    tenantId: string;
    snapshot: unknown;
    logoPng?: Buffer;
  },
  glyphRanges: [number, number][],
): TypstSnapshot {
  const parsed = snapshotSchema.safeParse(input.snapshot);
  if (!parsed.success) invalid('schema');
  if (parsed.data.tenant_id !== input.tenantId) {
    throw new TypstRenderError('TENANT_MISMATCH', 'snapshot owner differs');
  }
  validateLogo(parsed.data.branding.logo?.sha256 ?? null, input.logoPng);
  const tokens = validateTokens(parsed.data.branding.tokens);
  const snapshot = normalizeStrings(
    { ...parsed.data, branding: { ...parsed.data.branding, tokens } },
    glyphRanges,
  ) as TypstSnapshot;
  if (Buffer.byteLength(JSON.stringify(snapshot)) > MAX_SNAPSHOT_BYTES) {
    invalid('snapshot too large');
  }
  return snapshot;
}
