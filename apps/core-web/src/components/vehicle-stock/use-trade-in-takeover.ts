import { useRef, useState } from 'react'
import type { VehicleSaleTradeInInput } from '@/api/vehicle-stock'
import { readStockDataWarning, type StockDataWarning } from '@/pages/vehicle-stock/stock-data-warning'

/** The values the takeover check compares; a change to any of them asks again. */
function takeoverKey({ vin, make, model, year, mileage, plate }: VehicleSaleTradeInInput): string {
  return JSON.stringify([vin, make, model, year, mileage, plate])
}

/** Confirmation of a trade-in whose VIN belongs to a known vehicle. */
export function useTradeInTakeover() {
  const [pending, setPending] = useState<{ warning: StockDataWarning; input: VehicleSaleTradeInInput } | null>(null)
  const confirmedKey = useRef<string | null>(null)

  return {
    warning: pending?.warning ?? null,
    payload: (input: VehicleSaleTradeInInput): VehicleSaleTradeInInput =>
      takeoverKey(input) === confirmedKey.current ? { ...input, confirm_stock_data_overwrite: true } : input,
    /** True when the save was refused for confirmation: the dialog is open and nothing needs a toast. */
    capture: (error: unknown, input: VehicleSaleTradeInInput): boolean => {
      const warning = readStockDataWarning(error)
      if (warning) setPending({ warning, input })
      return warning !== null
    },
    /** Remembers the confirmation and returns the input to save again. */
    confirm: (): VehicleSaleTradeInInput | null => {
      if (!pending) return null
      confirmedKey.current = takeoverKey(pending.input)
      setPending(null)
      return pending.input
    },
    dismiss: () => setPending(null),
  }
}
