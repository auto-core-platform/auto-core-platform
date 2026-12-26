import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCreateVehicleOrder, useUpdateVehicleOrder } from '@/api/vehicle-orders'
import { getErrorMessage } from '@/lib/error-utils'
import type { vehicleOrderPayload } from './vehicle-order-form'

const AUTO_SAVE_DEBOUNCE_MS = 750

type Payload = ReturnType<typeof vehicleOrderPayload>
export type VehicleOrderSaveStatus = 'idle' | 'saving' | 'saved' | 'error'

type Options = {
  /** Empty until the order exists. */
  orderId: string
  payload: Payload
  enabled: boolean
  onCreated: (orderId: string) => void
}

/**
 * Saves the order 750 ms after the last change, and at once through `flush` before an action or when the page is left.
 * Saves run one after another and send what the form shows by then, so a slow first save never creates two orders.
 * `onCreated` is left out once the editor is gone, so a late first save does not pull the user back.
 */
export function useVehicleOrderAutosave(options: Options) {
  const { t } = useTranslation('vehicleStock')
  const { mutateAsync: create } = useCreateVehicleOrder()
  const { mutateAsync: update } = useUpdateVehicleOrder()
  const [status, setStatus] = useState<VehicleOrderSaveStatus>('idle')
  const latest = useRef(options)
  const queue = useRef<Promise<boolean>>(Promise.resolve(true))
  const createdId = useRef('')
  /** The stored values, set by `markStored` when the order is loaded. */
  const stored = useRef<string | null>(null)
  const failed = useRef<string | null>(null)
  const [failureReason, setFailureReason] = useState<string | null>(null)
  const running = useRef(0)
  const mounted = useRef(false)
  useEffect(() => {
    latest.current = options
  })
  // Declared before the save on unmount below, so that one already counts as "gone".
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const save = useCallback(async () => {
    const { payload, enabled, orderId, onCreated } = latest.current
    const serialized = JSON.stringify(payload)
    if (!enabled) return true
    // Incomplete input cannot be stored, so an action must not run on the older values.
    if (!payload) return false
    if (serialized === stored.current) return true
    setStatus('saving')
    failed.current = null
    setFailureReason(null)
    running.current += 1
    try {
      const id = orderId || createdId.current
      if (id) {
        await update({ id, data: payload })
      } else {
        createdId.current = (await create(payload)).id
        if (mounted.current) onCreated(createdId.current)
      }
      stored.current = serialized
      setStatus('saved')
      return true
    } catch (error) {
      failed.current = serialized
      setStatus('error')
      const message = getErrorMessage(error, t('orders.saveFailed'))
      setFailureReason(message)
      toast.error(message)
      return false
    } finally {
      running.current -= 1
    }
  }, [create, update, t])

  /** Resolves `false` when the shown values could not be stored. */
  const flush = useCallback(() => {
    queue.current = queue.current.then(save)
    return queue.current
  }, [save])

  const serialized = JSON.stringify(options.payload)
  useEffect(() => {
    if (serialized === stored.current || serialized === failed.current) return
    const timer = window.setTimeout(() => void flush(), AUTO_SAVE_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [serialized, flush])

  // A refused save the user walked away from is not sent again.
  useEffect(
    () => () => {
      if (JSON.stringify(latest.current.payload) !== failed.current) void flush()
    },
    [flush],
  )

  /** A save is running, or the shown values were not sent yet. */
  const hasPendingSave = useCallback(() => {
    const { payload, enabled } = latest.current
    const serialized = JSON.stringify(payload)
    const unsent = enabled && payload !== null && serialized !== stored.current && serialized !== failed.current
    return running.current > 0 || unsent
  }, [])

  /** The shown values were refused. */
  const saveFailed = useCallback(
    () => failed.current !== null && failed.current === JSON.stringify(latest.current.payload),
    [],
  )

  const markStored = useCallback((payload: Payload) => {
    stored.current = JSON.stringify(payload)
  }, [])

  return { status, flush, markStored, hasPendingSave, saveFailed, failureReason }
}
