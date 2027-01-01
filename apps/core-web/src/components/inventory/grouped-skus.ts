import type { TFunction } from 'i18next'

const SKUS_SHOWN = 3

/** The first part numbers of a group and how many more there are. */
export function formatGroupedSkus(skus: string[], t: TFunction<'inventory'>): string {
  const shown = skus.slice(0, SKUS_SHOWN).join(', ')
  return skus.length > SKUS_SHOWN
    ? t('bulk.adjustPrice.skusMore', { skus: shown, rest: skus.length - SKUS_SHOWN })
    : shown
}
