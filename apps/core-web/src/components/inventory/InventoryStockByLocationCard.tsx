import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useInventoryStockByLocation } from '@/api/inventory'
import type { InventoryItem } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatDateTime, formatNumber } from '@/lib/format'
import { MoveInventoryStockDialog } from './MoveInventoryStockDialog'

type Props = {
  item: Pick<InventoryItem, 'id' | 'sku' | 'name'>
  canMove: boolean
}

/** "Bestand je Lagerplatz": every bin of the active site that holds stock, with a direct "Umlagern" from that bin. */
export function InventoryStockByLocationCard({ item, canMove }: Props) {
  const { t } = useTranslation('inventory')
  const { data, isLoading, error } = useInventoryStockByLocation(item.id)
  const [fromId, setFromId] = React.useState<string | null>(null)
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
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('stockByLocation.columns.location')}</TableHead>
                <TableHead className="text-right">{t('stockByLocation.columns.onHand')}</TableHead>
                <TableHead className="text-right">{t('stockByLocation.columns.reserved')}</TableHead>
                <TableHead className="hidden sm:table-cell">{t('stockByLocation.columns.lastMovement')}</TableHead>
                {canMove ? <TableHead /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((row) => (
                <TableRow key={row.location_id}>
                  <TableCell className="font-medium">{row.location_code}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(row.quantity_on_hand)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(row.quantity_reserved)}</TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {row.last_movement_at ? formatDateTime(row.last_movement_at) : emDash}
                  </TableCell>
                  {canMove ? (
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11"
                        data-action-id={ENTITY_ACTION_IDS.inventoryItemMove}
                        aria-label={t('stockByLocation.moveAria', { location: row.location_code })}
                        onClick={() => setFromId(row.location_id)}
                      >
                        {t('stockByLocation.move')}
                      </Button>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
      </CardContent>
      {fromId ? (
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
