import type { TFunction } from 'i18next'

import type { CustomerPhoneNumber } from '@/lib/phone-digits'

/** Kind and note of a number, such as "Arbeit, ab 17 Uhr"; empty when neither is set. */
export function phoneDetails({ kind, note }: CustomerPhoneNumber, t: TFunction<'common'>): string {
  return [kind && t(`customerPhones.kind.${kind}`), note].filter(Boolean).join(', ')
}
