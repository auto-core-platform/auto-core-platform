import { useCallback, useEffect, useRef } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { toast } from 'sonner'
import { i18n } from '@/lib/i18n'
import { hasInvalidLines, type SalesOrderForm } from './sales-order-form'

type Save = (snapshot: SalesOrderForm, signal: AbortSignal) => Promise<void>

/** Saves run one after the other, so a new order or a new line can never be sent twice. */
export function useSerializedSave(save: Save): Save {
  const queueRef = useRef<Promise<void>>(Promise.resolve())
  return useCallback(
    (snapshot, signal) => {
      const run = queueRef.current.then(() => save(snapshot, signal))
      queueRef.current = run.catch(() => undefined)
      return run
    },
    [save],
  )
}

/**
 * Leaving the detail page with edits still pending (debounce not elapsed): send them now, unless the user chose to
 * discard them (the returned function).
 */
export function useSaveOnLeave(form: UseFormReturn<SalesOrderForm>, orderId: string | undefined, save: Save) {
  const discardedRef = useRef(false)
  const saveRef = useRef(save)
  useEffect(() => {
    saveRef.current = save
  })
  useEffect(() => {
    if (!orderId) return
    // A new order (other id) starts clean.
    discardedRef.current = false
    return () => {
      if (discardedRef.current) return
      const values = form.getValues()
      if (hasInvalidLines(values.items)) return
      saveRef.current(values, new AbortController().signal).catch(() => {
        toast.error(i18n.t('common:documentSave.error'))
      })
    }
  }, [orderId, form])
  return useCallback(() => {
    discardedRef.current = true
  }, [])
}
