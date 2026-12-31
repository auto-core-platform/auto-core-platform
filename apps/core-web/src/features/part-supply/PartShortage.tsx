import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useInventoryStockOtherSites } from '@/api/inventory'
import type { InventoryOtherSiteStock } from '@/api/types'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { partsDemandForOrderPath } from '@/lib/app-route-paths'
import { formatNumber, formatQuantityInput } from '@/lib/format'
import { EMPTY_TRANSFER_CONTEXT } from '@/pages/stock-transfers/stock-transfer-context-fields'
import { StockTransferCreateDialog } from '@/pages/stock-transfers/StockTransferCreateDialog'
import { useCreateAndOpenTransfer } from '@/pages/stock-transfers/useStockTransferPendingCreate'
import { usePartSupplyState } from './part-supply-context'

export interface ShortLine {
  id: string
  itemNo: string
  description: string
  catalogItemId?: string | null
  unit?: string
}

const BUTTON = 'min-h-11 line-table:pointer-fine:h-8 line-table:pointer-fine:min-h-8'

interface OtherSitesProps {
  line: ShortLine & { catalogItemId: string }
  orderId: string
  missingQty: number
}

/** Free stock at the other sites, each with a transfer request prefilled for this order. */
function OtherSites({ line, orderId, missingQty }: OtherSitesProps) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const { data, isError } = useInventoryStockOtherSites(line.catalogItemId)
  const createAndOpen = useCreateAndOpenTransfer()
  // Named in the dialog; the order page has loaded it already.
  const number = useQuery(workshopOrderDetailQueryOptions(orderId)).data?.order_number
  const [source, setSource] = useState<InventoryOtherSiteStock | null>(null)
  if (isError) return <span role="alert" className="text-destructive">{t('partSupply.otherSitesFailed')}</span>
  const name = line.description || line.itemNo
  return (
    <>
      {(data ?? []).map((site) => (
        <span key={site.site_id} className="flex flex-wrap items-center gap-2">
          <span className="tabular-nums">{t('partSupply.siteFree', { site: site.site_name, qty: formatNumber(site.quantity_available) })}</span>
          {can(access, 'stock.transfer.create') && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={BUTTON}
              data-action-id={ENTITY_ACTION_IDS.stockTransferCreate}
              aria-label={t('partSupply.transferAria', { name, site: site.site_name })}
              onClick={() => setSource(site)}
            >
              {t('partSupply.transfer')}
            </Button>
          )}
        </span>
      ))}
      {source && (
        <StockTransferCreateDialog
          open
          onOpenChange={(open) => {
            if (!open) setSource(null)
          }}
          onCreate={createAndOpen}
          prefill={{
            fromSiteId: source.site_id,
            part: { id: line.catalogItemId, sku: line.itemNo, name, unit: line.unit },
            quantity: formatQuantityInput(Math.min(missingQty, source.quantity_available)),
            context: { ...EMPTY_TRANSFER_CONTEXT, workshopOrderId: orderId },
            workshopOrder: number ? { id: orderId, number } : undefined,
          }}
        />
      )}
    </>
  )
}

/** A part the site cannot cover, that is neither ordered nor being transferred: the ways to get it (AUT-4057). */
export function PartShortage({ item, orderId }: { item: ShortLine; orderId: string }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const supply = usePartSupplyState()
  const stock = supply?.stock.get(item.id)
  if (!stock || stock.state === 'RESERVED') return null
  const coming = supply?.lines.get(item.id)
  if (coming?.orders.length || coming?.transfers.length || stock.openTransfers?.length) return null
  return (
    <div data-testid="line-shortage" className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1 text-xs">
      {item.catalogItemId && can(access, 'stock.read') && (
        <OtherSites line={{ ...item, catalogItemId: item.catalogItemId }} orderId={orderId} missingQty={stock.missingQty} />
      )}
      {can(access, 'parts.requisition.purchase') && (
        <Button asChild variant="outline" size="sm" className={BUTTON}>
          <Link to={partsDemandForOrderPath(orderId)} aria-label={t('partSupply.orderAria', { name: item.description || item.itemNo })}>
            {t('partSupply.order')}
          </Link>
        </Button>
      )}
    </div>
  )
}
