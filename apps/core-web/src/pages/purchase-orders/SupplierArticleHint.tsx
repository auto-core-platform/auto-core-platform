import { useTranslation } from 'react-i18next'
import { useVendorArticles } from '@/api/vendors'
import { formatDate } from '@/lib/format'
import { formatUnitPrice } from '@/lib/unit-price'
import type { VendorArticle } from '@/api/types'

/** The newest link of the part; a supplier may list it under more than one number. */
function newest(articles: VendorArticle[]) {
  return [...articles].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0]
}

/** AUT-3712: the supplier's number and last price of the part picked for a new order line. */
export function SupplierArticleHint({ vendorId, catalogItemId }: { vendorId: string | undefined; catalogItemId: string }) {
  const { t } = useTranslation('finance')
  const { data = [] } = useVendorArticles(vendorId, catalogItemId)
  const article = newest(data)
  if (!article) return null
  const numbers = data.map((entry) => entry.vendor_article_no).filter(Boolean)
  const parts = [
    numbers.length > 0 && t('vendorArticles.hintNumber', { number: numbers.join(', ') }),
    article.last_cost != null && t('vendorArticles.hintCost', { price: formatUnitPrice(Number(article.last_cost)) }),
    article.last_cost != null && article.last_cost_at && formatDate(new Date(article.last_cost_at)),
  ].filter(Boolean)
  if (parts.length === 0) return null
  return (
    <p role='status' data-testid='po-supplier-article-hint' className='mt-2 break-words text-xs text-muted-foreground'>
      {parts.join(' · ')}
    </p>
  )
}
