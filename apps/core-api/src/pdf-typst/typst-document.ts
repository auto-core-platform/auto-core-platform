/** Shared helpers for the document builders that feed the Typst template. */
import { createHash } from 'node:crypto';
import { code128Bars } from '../common/pdf/code128.js';
import { DEFAULT_DOCUMENT_BRAND_THEME } from '../document-branding/theme-v1.js';
import type {
  TypstBlock,
  TypstBranding,
  TypstBrandTokens,
  TypstSnapshot,
} from './typst-document.types.js';

export type * from './typst-document.types.js';

/** Everything `TypstRenderer` needs for one job apart from the tenant check. */
export type TypstDocument = {
  snapshot: TypstSnapshot;
  logoPng?: Buffer;
  images?: Record<string, Buffer>;
  substituteUnsupported?: boolean;
};

type BrandingSource = {
  tokens: TypstBrandTokens;
  logo?: { sha256: string } | null;
};

const PLAIN_TOKENS: TypstBrandTokens = {
  primary_color: DEFAULT_DOCUMENT_BRAND_THEME.primaryColor,
  secondary_color: DEFAULT_DOCUMENT_BRAND_THEME.secondaryColor,
  header_band: 'none',
  footer_band: 'none',
  header_text: '',
  footer_text: '',
};

/** Unbranded documents use the neutral theme and plain margins. */
export function plainBranding(): TypstBranding {
  return {
    preset_id: 'standard-v1',
    font_id: 'acp-sans-v1',
    letterhead: false,
    tokens: { ...PLAIN_TOKENS },
    logo: null,
  };
}

/** The frozen letterhead of a branded document. */
export function letterheadBranding(source: BrandingSource): TypstBranding {
  const { tokens } = source;
  return {
    preset_id: 'standard-v1',
    font_id: 'acp-sans-v1',
    letterhead: true,
    tokens: {
      primary_color: tokens.primary_color,
      secondary_color: tokens.secondary_color,
      header_band: tokens.header_band,
      footer_band: tokens.footer_band,
      header_text: tokens.header_text,
      footer_text: tokens.footer_text,
    },
    logo: source.logo ? { sha256: source.logo.sha256 } : null,
  };
}

/** The unbranded letterhead of a document that only has a workshop logo. */
export function logoBranding(logoPng: Buffer | undefined): TypstBranding {
  if (!logoPng) return plainBranding();
  return {
    ...plainBranding(),
    letterhead: true,
    logo: { sha256: createHash('sha256').update(logoPng).digest('hex') },
  };
}

/** `YYYY-MM-DD` of an instant; the template only uses it as the PDF creation date. */
export function isoDay(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return (Number.isNaN(date.getTime()) ? new Date(0) : date)
    .toISOString()
    .slice(0, 10);
}

/** Code 128 bars of `value`, or nothing when it holds characters set B cannot encode. */
export function barcodeBlocks(value: string, widthMm = 55): TypstBlock[] {
  try {
    const { bars, width } = code128Bars(value);
    return [
      { type: 'barcode', value, bars, modules: width, width_mm: widthMm },
    ];
  } catch {
    return [];
  }
}

const DATA_URL = /^data:image\/(png|jpeg|svg\+xml);base64,([A-Za-z0-9+/=]+)$/;
const EXTENSIONS = { png: 'png', jpeg: 'jpg', 'svg+xml': 'svg' } as const;

/** Decodes a stored `data:` picture into a named image file for the template. */
export function imageFromDataUrl(
  baseName: string,
  dataUrl: string | null | undefined,
): { name: string; bytes: Buffer } | null {
  const match = dataUrl ? DATA_URL.exec(dataUrl) : null;
  if (!match) return null;
  const extension = EXTENSIONS[match[1] as keyof typeof EXTENSIONS];
  return {
    name: `${baseName}.${extension}`,
    bytes: Buffer.from(match[2], 'base64'),
  };
}
