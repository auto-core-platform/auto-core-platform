export type ContactKind = 'phone' | 'email'

/** `tel:` / `mailto:` target; phone numbers are reduced to digits and a leading plus (no spaces). */
export function contactHref(kind: ContactKind, value: string): string {
  const trimmed = value.trim()
  if (kind === 'email') return `mailto:${trimmed}`
  const digits = trimmed.replace(/[^\d+]/g, '')
  const normalized = digits.startsWith('+') ? `+${digits.slice(1).replace(/\+/g, '')}` : digits.replace(/\+/g, '')
  return `tel:${normalized}`
}
