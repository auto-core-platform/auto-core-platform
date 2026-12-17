import { CatalogSourceBanner } from '@/components/workshop/CatalogSourceBanner'
import type { CatalogProviderOemConcern } from '@/api/types'
import type { CatalogSearchSession } from '@/features/workshop/catalog-source-copy'

/** Catalog source banners of the last parts and labor search. Home: top of the repair tasks card (AUT-2721). */
export function CatalogSourceBanners({
  catalogSearchSession,
  oemConcernCode,
}: {
  catalogSearchSession?: CatalogSearchSession
  oemConcernCode?: CatalogProviderOemConcern['code'] | null
}) {
  const parts = catalogSearchSession?.parts
  const labor = catalogSearchSession?.labor
  if (!parts && !labor) return null

  return (
    <div className='flex flex-wrap gap-2 pb-3' data-testid='catalog-source-banners'>
      {parts ? <CatalogSourceBanner metadata={parts} oemConcernCode={oemConcernCode} compact /> : null}
      {labor ? <CatalogSourceBanner metadata={labor} oemConcernCode={oemConcernCode} compact /> : null}
    </div>
  )
}
