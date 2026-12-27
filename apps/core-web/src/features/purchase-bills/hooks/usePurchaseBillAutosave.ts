import { useCallback, useEffect, useRef } from 'react'
import { reportSaveError, useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import { useInvalidDateFields } from '@/hooks/useInvalidDateFields'
import { AUTO_SAVE_DEBOUNCE_MS, hasUnreadableAmount, isDueBeforeInvoiceDate } from '../bill-utils'
import { signedLineErrorKey } from '../bill-line-signs'
import { invoiceDateIssue } from '../date-plausibility'
import { billConflictOf } from '../bill-conflict'
import type { PurchaseBillSaveStatus, PurchaseBillSnapshot } from '../types'

export { AUTO_SAVE_DEBOUNCE_MS }

type SavePurchaseBillSnapshot = (
  snapshot: Omit<PurchaseBillSnapshot, 'immediate'> & { signal: AbortSignal },
) => Promise<void>

type UsePurchaseBillAutosaveOptions = {
  enabled: boolean
  save: SavePurchaseBillSnapshot
}

export function usePurchaseBillAutosave({ enabled, save }: UsePurchaseBillAutosaveOptions) {
  // While a date field holds a text that is no date, nothing is saved (AUT-3256).
  const invalidDates = useInvalidDateFields(['invoiceDate', 'dueDate', 'postingDate'])
  const blocked = invalidDates.hasInvalid
  // After a conflict nothing of this form is saved or reported again; the form names it (AUT-3259).
  const discardRef = useRef<() => void>(() => {})
  const handleError = useCallback((error: unknown) => {
    if (billConflictOf(error)) discardRef.current()
    else reportSaveError(error)
  }, [])
  const { saveStatus, triggerAutoSave, flush, clearPendingSave, abortInFlightSave, markInvalid } =
    useDebouncedAutoSave<Omit<PurchaseBillSnapshot, 'immediate'>>({
      enabled,
      initialStatus: 'saved',
      save: async (snapshot, signal) => {
        await save({ ...snapshot, signal })
      },
      shouldSave: (snapshot) => Boolean(snapshot.vendorId && snapshot.vendorInvoiceNumber.trim()),
      onError: handleError,
    })
  useEffect(() => {
    discardRef.current = clearPendingSave
  }, [clearPendingSave])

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
        invoiceDateIssue(snapshot.invoiceDate) === 'outOfRange' ||
        isDueBeforeInvoiceDate(snapshot.invoiceDate, snapshot.dueDate) ||
        hasUnreadableAmount(snapshot.documentTotal, snapshot.lines) ||
        signedLineErrorKey(snapshot.lines) !== null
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
    invalidDates,
  }
}
