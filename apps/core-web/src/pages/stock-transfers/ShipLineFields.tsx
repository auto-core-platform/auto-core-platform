import { useTranslation } from 'react-i18next'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { StorageLocation } from '@/api/locations'
import type { StockTransfer } from '@/api/stock-transfers'
import { formatNumber } from '@/lib/format'
import { ShipSourceField } from './ShipSourceField'
import { shipQtyIssue, shipQtyText, shipRest, toShipLine, type ShipRemainder } from './ship-quantities'
import { TransferQtyInput } from './TransferQtyInput'
import type { TransferLineInputs } from './use-stock-transfer-detail'

interface ShipLineFieldsProps {
  line: StockTransfer['lines'][number]
  ctx: { transfer: Pick<StockTransfer, 'id'>; bins: StorageLocation[]; inputs: TransferLineInputs }
}

/** Ship quantity of a position (AUT-3553), the choice for the rest and the source bin of what ships. */
export function ShipLineFields({ line, ctx }: ShipLineFieldsProps) {
  const { t } = useTranslation(['inventory'])
  const { inputs } = ctx
  const part = line.sku ?? line.name ?? line.catalogItemId
  const text = shipQtyText(line, inputs.shipQtyByLine)
  const shipLine = toShipLine(line, inputs.shipQtyByLine)
  const rest = shipRest(line, inputs.shipQtyByLine)

  return (
    <div className="space-y-2">
      <TransferQtyInput
        className="h-11 w-24 lg:h-9"
        aria-label={t('inventory:stockTransfers.detail.ship.qtyLabel', { part })}
        value={text}
        onValueChange={(value) => inputs.setShipQty(line.id, value)}
        issue={shipQtyIssue(text, line)}
        max={line.approvedQty}
        errorId={`ship-qty-error-${line.id}`}
      />
      {rest > 0 ? (
        <div className="space-y-1">
          <p className="text-xs text-warning">
            {t('inventory:stockTransfers.detail.ship.rest', { qty: formatNumber(rest) })}
          </p>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label={t('inventory:stockTransfers.detail.ship.restLabel', { part })}
            className="justify-start gap-2"
            value={inputs.remainderByLine[line.id] ?? 'LATER'}
            onValueChange={(value) => {
              if (value) inputs.setRemainder(line.id, value as ShipRemainder)
            }}
          >
            <ToggleGroupItem value="LATER" className="min-h-11">
              {t('inventory:stockTransfers.detail.ship.later')}
            </ToggleGroupItem>
            <ToggleGroupItem value="DROP" className="min-h-11">
              {t('inventory:stockTransfers.detail.ship.drop')}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      ) : null}
      {Number(shipLine.approvedQty) > 0 ? <ShipSourceField line={shipLine} ctx={ctx} /> : null}
    </div>
  )
}
