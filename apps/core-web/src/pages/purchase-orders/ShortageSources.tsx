import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { PartsShortage } from '@/api/types'
import { Button } from '@/components/ui/button'
import { canCreateStockTransfer } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatQuantity } from '@/lib/format'
import { ShortageOpenTransfers } from './ShortageOpenTransfers'
import type { StartShortageTransfer } from './use-shortage-transfer'

/** Where a shortage line can come from without buying: open transfers and free stock of other sites (AUT-3545). */
export function ShortageSources({ shortage, onTransfer }: { shortage: PartsShortage; onTransfer: StartShortageTransfer }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const canTransfer = canCreateStockTransfer(access)
  return (
    <div className="text-sm tabular-nums text-muted-foreground">
      <ShortageOpenTransfers transfers={shortage.openTransfers} />
      {shortage.otherSiteStock.map((site) => (
        <div key={site.siteId} className="flex flex-wrap items-center gap-2 pt-1" data-testid="shortage-other-site">
          <span>{t('shortages.otherSiteFree', { site: site.siteName, quantity: formatQuantity(Number(site.freeQuantity)) })}</span>
          {canTransfer ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="max-sm:min-h-11"
              aria-label={t('shortages.transferLine', { item: `${shortage.itemNo} ${shortage.description}`, site: site.siteName })}
              data-action-id={ENTITY_ACTION_IDS.partsShortageTransfer}
              onClick={() => onTransfer(shortage, site)}
            >
              {t('shortages.transfer')}
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  )
}
