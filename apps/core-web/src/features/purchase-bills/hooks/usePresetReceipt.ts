import { useEffect, useRef } from 'react'
import type { BillLine } from '../types'

type PresetReceiptParams = {
  /** Purchase order whose open receipts are preselected on a new bill. */
  receiptId?: string
  isEdit: boolean
  /** True once the receipt is among the vendor's open receipts. */
  isAvailable: boolean
  applyReceipt: (receiptId: string) => void
  lines: BillLine[]
}

/** Preselects the open receipt lines of one purchase order, once, on a new bill. */
export function usePresetReceipt({ receiptId, isEdit, isAvailable, applyReceipt, lines }: PresetReceiptParams) {
  const applied = useRef(false)
  useEffect(() => {
    if (!receiptId || isEdit || !isAvailable || applied.current || lines.length > 0) return
    applied.current = true
    applyReceipt(receiptId)
  }, [receiptId, isEdit, isAvailable, applyReceipt, lines.length])
}
