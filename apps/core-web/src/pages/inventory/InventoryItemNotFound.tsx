import { useTranslation } from 'react-i18next'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { NotFoundCard } from '@/pages/not-found/NotFoundCard'

/** "Artikel nicht gefunden" with a way back to the stock list (invalid or unknown article link). */
export function InventoryItemNotFound() {
  const { t } = useTranslation('inventory')
  return (
    <div className="flex justify-center py-8">
      <NotFoundCard
        title={t('ledger.notFoundTitle')}
        description=""
        backTo={APP_ROUTE_PATHS.inventory}
        backLabel={t('ledger.backToInventory')}
      />
    </div>
  )
}
