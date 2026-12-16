const ISO_ALPHA2 = /^[A-Za-z]{2}$/;

/**
 * Display-only country line for PDFs: ISO codes become the country name in the
 * document language, the seller's own country is omitted, and free text that is
 * not an ISO code is returned unchanged. Never used for stored snapshot data.
 */
export function formatAddressCountry(
  code: string | null | undefined,
  sellerCountryIso: string | null | undefined,
  locale: string,
): string {
  if (!code) {
    return '';
  }
  const trimmed = code.trim();
  if (!ISO_ALPHA2.test(trimmed)) {
    return code;
  }
  const iso = trimmed.toUpperCase();
  if (sellerCountryIso && sellerCountryIso.toUpperCase() === iso) {
    return '';
  }
  if (iso === 'ZZ') {
    return code;
  }
  try {
    const name = new Intl.DisplayNames([locale], {
      type: 'region',
      fallback: 'none',
    }).of(iso);
    return name ?? code;
  } catch {
    return code;
  }
}
