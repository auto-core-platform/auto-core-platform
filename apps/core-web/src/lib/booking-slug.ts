const GERMAN_TRANSLITERATION: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' }

/** Turns free text ("Autohaus Müller") into a booking slug ("autohaus-mueller"): a-z, 0-9, single hyphens. */
export function slugifyBookingSlug(input: string): string {
  return input
    .normalize('NFC')
    .toLowerCase()
    .replace(/[äöüß]/g, (char) => GERMAN_TRANSLITERATION[char] ?? char)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .slice(0, 48)
}

/** Final form for saving: no leading or trailing hyphen. */
export function finalizeBookingSlug(input: string): string {
  return slugifyBookingSlug(input).replace(/^-+|-+$/g, '')
}
