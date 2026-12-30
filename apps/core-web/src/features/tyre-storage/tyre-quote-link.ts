import type { TFunction } from 'i18next'
import type { TyreSet } from '@/api/tyre-storage'

const SEASONS = ['WINTER', 'SUMMER', 'ALL_SEASON'] as const
type Season = (typeof SEASONS)[number]

function tyreSize(tyreSet: Pick<TyreSet, 'dimension' | 'latestMeasurement'>): string {
  return tyreSet.dimension?.trim() || tyreSet.latestMeasurement?.wheels?.find((wheel) => wheel.size)?.size?.trim() || ''
}

/** A new sales quote for the set's customer, with season and size for its note. */
export function tyreQuoteHref(tyreSet: Pick<TyreSet, 'customerId' | 'season' | 'dimension' | 'latestMeasurement'>): string {
  const params = new URLSearchParams({ quote: '1', customerId: tyreSet.customerId ?? '', tyreSeason: tyreSet.season })
  const size = tyreSize(tyreSet)
  if (size) params.set('tyreSize', size)
  return `/sales-orders/new?${params.toString()}`
}

/** Note of a quote opened from a tyre set; empty for every other entry. */
export function tyreQuoteNote(params: URLSearchParams, t: TFunction<'sales'>): string {
  const season = SEASONS.find((value) => value === params.get('tyreSeason')) as Season | undefined
  if (!season) return ''
  const label = t(`tyreQuote.season.${season}`, { ns: 'common' })
  const size = params.get('tyreSize')?.trim().slice(0, 40)
  return size ? t('tyreQuote.noteWithSize', { ns: 'common', season: label, size }) : t('tyreQuote.note', { ns: 'common', season: label })
}
