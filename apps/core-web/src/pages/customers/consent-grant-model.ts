import type { ConsentTexts } from '@/api/customer-consent'

export const GRANT_CHANNELS = ['EMAIL', 'SMS', 'PHONE'] as const

export type GrantChannel = (typeof GRANT_CHANNELS)[number]
export type GrantContact = { email: string | null; phone: string | null }
export type ConsentText = ConsentTexts['texts'][number]

export function toGrantContact(email: string | null | undefined, phone: string | null | undefined): GrantContact {
  return { email: email ?? null, phone: phone ?? null }
}

/** Why a whole channel cannot be granted: the customer has no address or number for it. */
export function blockedChannels({ email, phone }: GrantContact): { email: GrantChannel[]; phone: GrantChannel[] } {
  return {
    email: email?.trim() ? [] : ['EMAIL'],
    phone: phone?.trim() ? [] : ['SMS', 'PHONE'],
  }
}

export function pairKey(purpose: string, channel: string): string {
  return `${purpose}|${channel}`
}

/** The ticked texts in template order; a pair of a blocked channel is never part of the grant. */
export function selectedTexts(texts: readonly ConsentText[], selected: ReadonlySet<string>, contact: GrantContact): ConsentText[] {
  const blocked = blockedChannels(contact)
  const closed = new Set<string>([...blocked.email, ...blocked.phone])
  return texts.filter((text) => selected.has(pairKey(text.purpose, text.channel)) && !closed.has(text.channel))
}
