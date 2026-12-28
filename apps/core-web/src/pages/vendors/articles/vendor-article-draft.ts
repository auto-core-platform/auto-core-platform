import { hasTooManyPriceDecimals, parseLocalizedUnitPrice, unitPriceToText } from '@/lib/unit-price'
import type { VendorArticle } from '@/api/types'

export interface VendorArticleDraft {
  number: string
  cost: string
}

export function vendorArticleDraft(article: VendorArticle | null): VendorArticleDraft {
  return {
    number: article?.vendor_article_no ?? '',
    cost: article?.last_cost == null ? '' : unitPriceToText(article.last_cost),
  }
}

/** `undefined`: the typed price is no price; an empty field means no price. */
export function draftCost(text: string, language: string): number | null | undefined {
  if (text.trim() === '') return null
  if (hasTooManyPriceDecimals(text)) return undefined
  const cost = parseLocalizedUnitPrice(text, language)
  return cost === null || cost < 0 ? undefined : cost
}
