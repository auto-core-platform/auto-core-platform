import { UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { InvoiceSnapshot } from './invoice-snapshot.js';

export function createRenderInputUnavailableError(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'BRAND_RENDER_INPUT_UNAVAILABLE',
    message: 'Frozen branding render inputs are unavailable.',
  });
}

/**
 * Returns the frozen logo as a PNG data URL, or null when the branding has no
 * logo. Fails closed when the logo bytes are missing or do not match the
 * checksum frozen into the snapshot.
 */
export function resolveBrandingLogoDataUrl(
  branding: InvoiceSnapshot['branding'] | undefined,
  logoPng: Buffer | undefined,
): string | null {
  const logo = branding?.logo;
  if (!logo) return null;
  if (
    !logoPng ||
    createHash('sha256').update(logoPng).digest('hex') !== logo.sha256
  ) {
    throw createRenderInputUnavailableError();
  }
  return `data:image/png;base64,${logoPng.toString('base64')}`;
}

export function resolveInvoiceLogoDataUrl(
  snapshot: InvoiceSnapshot,
  logoPng: Buffer | undefined,
): string | null {
  return resolveBrandingLogoDataUrl(snapshot.branding, logoPng);
}
