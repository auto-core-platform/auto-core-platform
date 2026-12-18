import { regionNameInLocale } from '@/lib/format/intl-private'

/** Country name for an ISO 3166-1 alpha-2 code in the UI language; any other text (free input) stays as typed. */
export function formatCountryName(value: string, language: string): string {
  const code = value.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(code)) return value
  const name = regionNameInLocale(code, language)
  return name && name !== code ? name : value
}
