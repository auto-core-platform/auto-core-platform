import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useInventoryStockByLocation } from '@/api/inventory'
import { useLocations } from '@/api/locations'
import { BinPicker } from '@/components/inventory/BinPicker'
import { presetReceiveBin, type DefaultBinRow } from '@/components/inventory/default-bin'
import { Label } from '@/components/ui/label'
import { PrintLabelDialog } from './PrintLabelDialog'

/** What a goods receipt hands over: the bin booked into and the labels wanted. */
export type PartLabelRequest = { binId?: string; copies?: number }

type PartLabelDialogProps = {
  item: { id: string; sku: string; name: string; default_locations?: DefaultBinRow[] }
  request: PartLabelRequest
  onClose: () => void
}

/**
 * Label of a part: SKU, name, storage bin and barcode. Only these fields reach the label, never a purchase price.
 * The bin is the one booked into, else the default bin, else the first bin with stock.
 */
export function PartLabelDialog({ item, request, onClose }: PartLabelDialogProps) {
  const { t } = useTranslation('inventory')
  const locations = useLocations().data ?? []
  const stocked = useInventoryStockByLocation(item.id).data ?? []
  const [pickedId, setPickedId] = React.useState<string | null>(null)
  const presetId = request.binId || presetReceiveBin(item.default_locations, locations) || stocked[0]?.location_id || ''
  const binId = pickedId ?? presetId
  const binCode =
    locations.find((location) => location.id === binId)?.code ??
    stocked.find((row) => row.location_id === binId)?.location_code

  return (
    <PrintLabelDialog label={{ code: item.sku, name: item.name, binCode }} defaultCopies={request.copies} onClose={onClose}>
      <div className="grid gap-2">
        <Label>{t('labels.bin')}</Label>
        <BinPicker
          ariaLabel={t('labels.bin')}
          placeholder={t('dialogs.receiveStock.selectBin')}
          value={binId}
          onChange={setPickedId}
          locations={locations}
        />
      </div>
    </PrintLabelDialog>
  )
}
