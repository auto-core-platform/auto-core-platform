import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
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
/** The shown values were refused. */
const isRefused = (payload: Payload, failed: string | null) => failed !== null && failed === JSON.stringify(payload)

/** The shown values can be stored, but were neither sent nor refused. */
function isUnsent({ payload, enabled }: Options, stored: string | null, failed: string | null) {
  return enabled && payload !== null && JSON.stringify(payload) !== stored && !isRefused(payload, failed)
}

/** Creates the order on the first write and updates it from then on, so a slow first save never creates two. */
function useOrderWrite() {
  const { mutateAsync: create } = useCreateVehicleOrder()
  const { mutateAsync: update } = useUpdateVehicleOrder()
  const createdId = useRef('')
  return useCallback(
    async (orderId: string, data: NonNullable<Payload>) => {
      const id = orderId || createdId.current
      if (id) {
        await update({ id, data })
        return null
      }
      createdId.current = (await create(data)).id
      return createdId.current
    },
    [create, update],
  )
}

/** Declare it before an effect that saves on unmount, so that save already counts as "gone". */
function useIsMounted() {
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  return mounted
}

/** Saves 750 ms after the last change, and once more when the editor closes. */
function useSaveTriggers(
  payload: Payload,
  flush: () => Promise<boolean>,
  stored: RefObject<string | null>,
  failed: RefObject<string | null>,
) {
  const serialized = JSON.stringify(payload)
  useEffect(() => {
    if (serialized === stored.current || serialized === failed.current) return
    const timer = window.setTimeout(() => void flush(), AUTO_SAVE_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [serialized, flush, stored, failed])

  const latest = useRef(payload)
  useEffect(() => {
    latest.current = payload
  })
  // A refused save the user walked away from is not sent again.
  useEffect(
    () => () => {
      if (!isRefused(latest.current, failed.current)) void flush()
    },
    [flush, failed],
  )
}

/** What became of the last write: its status, what was refused and why, and whether one is running. */
function useTrackedSave() {
  const { t } = useTranslation('vehicleStock')
  const [status, setStatus] = useState<VehicleOrderSaveStatus>('idle')
  const [failureReason, setFailureReason] = useState<string | null>(null)
  const failed = useRef<string | null>(null)
  const running = useRef(0)
  /** Resolves `false` when `write` was refused; `serialized` is what it sends. */
  const track = useCallback(
    async (serialized: string, write: () => Promise<void>) => {
      setStatus('saving')
      failed.current = null
      setFailureReason(null)
      running.current += 1
      try {
        await write()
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
    },
    [t],
  )
  return { status, failureReason, failed, running, track }
}

export function useVehicleOrderAutosave(options: Options) {
  const write = useOrderWrite()
  const { status, failureReason, failed, running, track } = useTrackedSave()
  const latest = useRef(options)
  const queue = useRef<Promise<boolean>>(Promise.resolve(true))
  /** The stored values, set by `markStored` when the order is loaded. */
  const stored = useRef<string | null>(null)
  const mounted = useIsMounted()
  useEffect(() => {
    latest.current = options
  })

  const save = useCallback(async () => {
    const { payload, enabled, orderId, onCreated } = latest.current
    const serialized = JSON.stringify(payload)
    if (!enabled) return true
    // Incomplete input cannot be stored, so an action must not run on the older values.
    if (!payload) return false
    if (serialized === stored.current) return true
    return track(serialized, async () => {
      const createdId = await write(orderId, payload)
      if (createdId && mounted.current) onCreated(createdId)
      stored.current = serialized
    })
  }, [write, mounted, track])

  /** Resolves `false` when the shown values could not be stored. */
  const flush = useCallback(() => {
    queue.current = queue.current.then(save)
    return queue.current
  }, [save])

  useSaveTriggers(options.payload, flush, stored, failed)

  /** A save is running, or the shown values were not sent yet. */
  const hasPendingSave = useCallback(
    () => running.current > 0 || isUnsent(latest.current, stored.current, failed.current),
    [failed, running],
  )

  const saveFailed = useCallback(() => isRefused(latest.current.payload, failed.current), [failed])

  const markStored = useCallback((payload: Payload) => {
    stored.current = JSON.stringify(payload)
  }, [])

  return { status, flush, markStored, hasPendingSave, saveFailed, failureReason }
}
