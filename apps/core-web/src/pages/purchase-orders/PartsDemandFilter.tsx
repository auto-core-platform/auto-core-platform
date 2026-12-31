import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useDebouncedSearchDraft } from '@/hooks/useDebouncedSearchDraft'
import { PARTS_DEMAND_SEARCH_MAX_LENGTH, type PartsDemandParams } from './use-parts-demand-params'

/** Search of the parts demand; opened from an order, it also says that only its parts are shown (AUT-4406). */
export function PartsDemandFilter({ params, orderNumber }: { params: PartsDemandParams; orderNumber: string | undefined }) {
  const { t } = useTranslation('finance')
  const [draft, setDraft] = useDebouncedSearchDraft(params.search, params.setSearch)
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div role="search" className="relative w-full sm:max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          data-list-filter
          type="search"
          className="min-h-11 w-full pl-9"
          aria-label={t('shortages.filter.search')}
          placeholder={t('shortages.filter.searchPlaceholder')}
          maxLength={PARTS_DEMAND_SEARCH_MAX_LENGTH}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </div>
      {params.orderId ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="parts-demand-order">
          <span className="text-sm">{orderNumber ? t('shortages.filter.onlyOrder', { number: orderNumber }) : t('shortages.filter.onlyThisOrder')}</span>
          <Button asChild variant="outline" className="min-h-11">
            <Link to={{ search: params.allOrdersSearch }} replace>
              {t('shortages.filter.allOrders')}
            </Link>
          </Button>
        </div>
      ) : null}
    </div>
  )
}
