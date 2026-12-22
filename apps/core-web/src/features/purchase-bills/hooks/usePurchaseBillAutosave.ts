import { useCallback, useEffect, useRef } from 'react'
import { useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import { AUTO_SAVE_DEBOUNCE_MS, hasOverDelivery, hasUnreadableAmount, isDueBeforeInvoiceDate } from '../bill-utils'
import type { PurchaseBillSaveStatus, PurchaseBillSnapshot } from '../types'

export { AUTO_SAVE_DEBOUNCE_MS }

type SavePurchaseBillSnapshot = (
  snapshot: Omit<PurchaseBillSnapshot, 'immediate'> & { signal: AbortSignal },
) => Promise<void>

type UsePurchaseBillAutosaveOptions = {
  enabled: boolean
  /** A date field holds a text that is no date: nothing is saved until it is one again (AUT-3256). */
  blocked?: boolean
  save: SavePurchaseBillSnapshot
}

export function usePurchaseBillAutosave({ enabled, blocked = false, save }: UsePurchaseBillAutosaveOptions) {
  const { saveStatus, triggerAutoSave, flush, clearPendingSave, abortInFlightSave, markInvalid } =
    useDebouncedAutoSave<Omit<PurchaseBillSnapshot, 'immediate'>>({
      enabled,
      initialStatus: 'saved',
      save: async (snapshot, signal) => {
        await save({ ...snapshot, signal })
      },
      shouldSave: (snapshot) => Boolean(snapshot.vendorId && snapshot.vendorInvoiceNumber.trim()),
    })

  /** The latest change made while blocked; it is saved once the block ends. */
  const heldRef = useRef<PurchaseBillSnapshot | null>(null)

  const triggerPurchaseBillAutoSave = useCallback(
    (snapshot: PurchaseBillSnapshot) => {
      if (blocked) {
        heldRef.current = { ...snapshot, immediate: true }
        markInvalid()
        return
      }
      if (
        isDueBeforeInvoiceDate(snapshot.invoiceDate, snapshot.dueDate) ||
        hasOverDelivery(snapshot.lines) ||
        hasUnreadableAmount(snapshot.documentTotal, snapshot.lines)
      ) {
        markInvalid()
        return
      }
      const { immediate, ...rest } = snapshot
      triggerAutoSave(rest, { immediate })
    },
    [blocked, triggerAutoSave, markInvalid],
  )

  useEffect(() => {
    if (blocked) {
      markInvalid()
      return
    }
    const held = heldRef.current
    heldRef.current = null
    if (held) triggerPurchaseBillAutoSave(held)
  }, [blocked, markInvalid, triggerPurchaseBillAutoSave])

  return {
    saveStatus: saveStatus as PurchaseBillSaveStatus,
    triggerAutoSave: triggerPurchaseBillAutoSave,
    flush,
    clearPendingSave,
    abortInFlightSave,
  }
}
