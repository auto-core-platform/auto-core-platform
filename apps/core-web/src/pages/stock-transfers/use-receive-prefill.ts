import { useEffect } from 'react'
import { useInventoryItem } from '@/api/inventory'
import type { StorageLocation } from '@/api/locations'
import type { StockTransfer } from '@/api/stock-transfers'
import { presetReceiveBin } from '@/components/inventory/default-bin'
import { formatQuantityInput } from '@/lib/format'
import { outstandingQty } from './stock-transfer-progress'
import type { TransferLineInputs } from './use-stock-transfer-detail'

/**
 * Pre-fills a receivable line once: quantity = open quantity, bin = the article's default bin at the
 * active site. Typed or picked values (also a cleared field) are never overwritten (AUT-1283).
 */
export function useReceivePrefill(
  line: StockTransfer['lines'][number],
  bins: StorageLocation[],
  inputs: TransferLineInputs,
) {
  const { data: item } = useInventoryItem(line.catalogItemId)
  const { setReceiveQty, setDestLocation } = inputs
  const qtyUntouched = inputs.receiveQtyByLine[line.id] === undefined
  const binUntouched = !line.destLocationId && inputs.destLocationByLine[line.id] === undefined
  const presetBin = presetReceiveBin(item?.default_locations, bins)
  const openQty = outstandingQty(line)

  useEffect(() => {
    if (qtyUntouched && openQty > 0) setReceiveQty(line.id, formatQuantityInput(openQty))
  }, [qtyUntouched, openQty, line.id, setReceiveQty])

  useEffect(() => {
    if (binUntouched && presetBin) setDestLocation(line.id, presetBin)
  }, [binUntouched, presetBin, line.id, setDestLocation])
}
