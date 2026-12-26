import { useCallback, type RefObject } from 'react'

import type { VehicleSale } from '@/api/vehicle-stock'
import type { VehicleSaleTradeInHandle } from '@/components/vehicle-stock/VehicleSaleTradeInSection'
import type { VehicleSaleDraft } from '@/pages/vehicle-stock/useVehicleSaleAutosave'
import { TradeInValueCard } from './TradeInValueCard'

type Props = {
  sale: VehicleSale | undefined
  draft: VehicleSaleDraft
  tradeInRef: RefObject<VehicleSaleTradeInHandle | null>
  /** Fetches the stored sale again. */
  reloadSale: () => Promise<boolean>
  /** Remounts the page, so that the trade-in form holds the new value and cannot autosave the old one. */
  onReload: () => void
}

function Card({ sale, draft, tradeInRef, reloadSale, onReload }: Props & { sale: VehicleSale }) {
  const isDraft = sale.status === 'DRAFT'
  const beforeApply = useCallback(async () => {
    await draft.settlePendingSave()
    if (isDraft) await tradeInRef.current?.flush()
  }, [draft, isDraft, tradeInRef])
  const onApplied = useCallback(async () => {
    await reloadSale()
    onReload()
  }, [reloadSale, onReload])
  return <TradeInValueCard saleId={sale.id} beforeApply={beforeApply} onApplied={onApplied} />
}

/** The handover card of a sale that has a trade-in, or had one taken out after the invoice. */
export function VehicleSaleTradeInValue({ sale, ...props }: Props) {
  if (!sale || !(sale.trade_in_purchase || sale.status === 'INVOICED')) return null
  return <Card sale={sale} {...props} />
}
