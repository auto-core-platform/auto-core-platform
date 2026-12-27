import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useInventoryStockOtherSites } from '@/api/inventory'
import type { InventoryItem, InventoryOtherSiteStock } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatNumber } from '@/lib/format'
import { StockTransferCreateDialog } from '@/pages/stock-transfers/StockTransferCreateDialog'
import { useStockTransferSubmit, type StockTransferCreateRequest } from '@/pages/stock-transfers/useStockTransferPendingCreate'

type Props = {
  item: Pick<InventoryItem, 'id' | 'sku' | 'name' | 'unit'>
  canRequest: boolean
}

/** Resolves to null once the transfer is open, else to the failure text the dialog shows. */
function useCreateAndOpenTransfer() {
  const submit = useStockTransferSubmit()
  return async (request: StockTransferCreateRequest) => {
    try {
      submit.onCreated(await submit.create(request))
      return null
    } catch (failure: unknown) {
      return submit.describeError(failure)
    }
  }
}

function OtherSiteRows({
  rows,
  canRequest,
  onRequest,
}: {
  rows: InventoryOtherSiteStock[]
  canRequest: boolean
  onRequest: (siteId: string) => void
}) {
  const { t } = useTranslation('inventory')
  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => (
        <li key={row.site_id} data-testid="other-site-row" className="flex items-center justify-between gap-3 py-3">
          <p className="min-w-0 text-sm font-medium tabular-nums">
            {t('otherSites.siteQuantity', { site: row.site_name, count: formatNumber(row.quantity_available) })}
          </p>
          {canRequest ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 shrink-0"
              data-action-id={ENTITY_ACTION_IDS.stockTransferCreate}
              aria-label={t('otherSites.requestAria', { site: row.site_name })}
              onClick={() => onRequest(row.site_id)}
            >
              {t('otherSites.request')}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

/** "Bestand an anderen Standorten": available stock at the other sites of the same company, with a prefilled transfer request. Hidden while loading and when no other site has stock. */
export function InventoryOtherSitesCard({ item, canRequest }: Props) {
  const { t } = useTranslation('inventory')
  const { data, isLoading, error } = useInventoryStockOtherSites(item.id)
  const createAndOpen = useCreateAndOpenTransfer()
  const [fromSiteId, setFromSiteId] = React.useState<string | null>(null)

  if (isLoading) return null
  if (!error && (!data || data.length === 0)) return null

  return (
    <Card data-testid="inventory-other-sites">
      <CardHeader className="space-y-0">
        <CardTitle className="text-base font-semibold">{t('otherSites.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {t('otherSites.failed')}
          </p>
        ) : (
          <OtherSiteRows rows={data ?? []} canRequest={canRequest} onRequest={setFromSiteId} />
        )}
      </CardContent>
      {fromSiteId ? (
        <StockTransferCreateDialog
          key={fromSiteId}
          open
          onOpenChange={(open) => {
            if (!open) setFromSiteId(null)
          }}
          onCreate={createAndOpen}
          prefill={{ fromSiteId, part: item, quantity: '1' }}
        />
      ) : null}
    </Card>
  )
}
