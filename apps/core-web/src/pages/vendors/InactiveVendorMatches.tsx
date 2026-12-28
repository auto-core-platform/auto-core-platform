import { useTranslation } from 'react-i18next'
import { useInactiveVendorMatches } from '@/api/vendor-inactive-matches'
import { Button } from '@/components/ui/button'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'

type Props = { query: DataTableQueryParams; includeInactive: boolean; onShow: () => void }

/** "1 inaktiver Lieferant passt – anzeigen": the search would otherwise read as "no such supplier" (AUT-3716). */
export function InactiveVendorMatches({ query, includeInactive, onShow }: Props) {
  const { t } = useTranslation('finance')
  const count = useInactiveVendorMatches(query, includeInactive)
  return (
    <div role="status" className="empty:hidden">
      {count > 0 ? (
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-11 max-w-full whitespace-normal md:min-h-8"
          data-action-exempt="ui-state"
          onClick={onShow}
        >
          {t('vendors.list.inactiveMatches', { count })}
        </Button>
      ) : null}
    </div>
  )
}
