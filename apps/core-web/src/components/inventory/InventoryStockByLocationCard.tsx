import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useInventoryStockByLocation } from '@/api/inventory'
import type { InventoryItem } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { formatDateTime } from '@/lib/format'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { MoveInventoryStockDialog } from './MoveInventoryStockDialog'

type Props = {
  item: Pick<InventoryItem, 'id' | 'sku' | 'name' | 'unit'> & Partial<Pick<InventoryItem, 'default_locations'>>
  canMove: boolean
}

/** "Bestand je Lagerplatz": every bin of the active site that holds stock, with a direct "Umlagern" from that bin. */
export function InventoryStockByLocationCard({ item, canMove }: Props) {
  const { t } = useTranslation('inventory')
  const formatQuantity = useQuantityWithUnit()
  const { data, isLoading, error } = useInventoryStockByLocation(item.id)
  const [fromId, setFromId] = React.useState<string | null>(null)
  useActionParamOpen(ENTITY_ACTION_IDS.inventoryItemMove, () => {
    if (canMove) setFromId('')
  })
  const emDash = t('partsList.notAvailable')

  return (
    <Card data-testid="inventory-stock-by-location">
      <CardHeader className="flex flex-row items-center gap-2 space-y-0">
        <CardTitle className="text-base font-semibold">{t('stockByLocation.title')}</CardTitle>
        <InfoHint label={t('stockByLocation.moveInfoLabel')}>{t('stockByLocation.moveInfo')}</InfoHint>
      </CardHeader>
      <CardContent>
        {isLoading ? <p className="text-sm text-muted-foreground">{t('stockByLocation.loading')}</p> : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {t('stockByLocation.failed')}
          </p>
        ) : null}
        {!isLoading && !error && data?.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('stockByLocation.empty')}</p>
        ) : null}
        {data && data.length > 0 ? (
          <ul className="divide-y divide-border">
            {data.map((row) => (
              <li key={row.location_id} data-testid="stock-by-location-row" className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1 text-sm">
                  <p className="font-medium text-foreground">{row.location_name}</p>
                  <p className="truncate text-xs text-muted-foreground">{row.location_code}</p>
                  <p className="tabular-nums text-muted-foreground">
                    {t('stockByLocation.columns.onHand')}: <span className="font-medium text-foreground">{formatQuantity(row.quantity_on_hand, item.unit)}</span>
                    {' · '}
                    {t('stockByLocation.columns.reserved')}: <span className="font-medium text-foreground">{formatQuantity(row.quantity_reserved, item.unit)}</span>
                  </p>
                  {(row.transfer_reservations ?? []).map((hold) => (
                    <Link
                      key={hold.transfer_id}
                      to={`/stock-transfers/${hold.transfer_id}`}
                      className="flex min-h-11 items-center font-medium text-primary underline"
                    >
                      {t('stockByLocation.reservedFor', {
                        number: hold.transfer_number,
                        quantity: formatQuantity(hold.quantity, item.unit),
                      })}
                    </Link>
                  ))}
                  <p className="text-xs text-muted-foreground">
                    {t('stockByLocation.columns.lastMovement')}: {row.last_movement_at ? formatDateTime(row.last_movement_at) : emDash}
                  </p>
                </div>
                {canMove ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 shrink-0"
                    data-action-id={ENTITY_ACTION_IDS.inventoryItemMove}
                    aria-label={t('stockByLocation.moveAria', { location: row.location_name })}
                    onClick={() => setFromId(row.location_id)}
                  >
                    {t('stockByLocation.move')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
      {fromId !== null ? (
        <MoveInventoryStockDialog
          key={fromId}
          item={item}
          initialFromId={fromId}
          open
          onOpenChange={(open) => {
            if (!open) setFromId(null)
          }}
          onDone={() => setFromId(null)}
        />
      ) : null}
    </Card>
  )
}
