import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useCreateVehiclePurchase,
  useUpdateVehiclePurchase,
  type CreateVehiclePurchaseInput,
  type PatchVehiclePurchaseInput,
} from '@/api/vehicle-stock'
import { scheduleWhenDatesValid } from '@/components/ui/date-guard'
import { getErrorMessage } from '@/lib/error-utils'
import { containedNovaPatch } from './contained-nova'

const AUTO_SAVE_DEBOUNCE_MS = 750

/** An update leaves a missing key unchanged, so an emptied optional field is sent as `null`. */
function toPurchasePatch(
  { contained_nova_amount, ...payload }: CreateVehiclePurchaseInput,
  lastSaved: string | null,
): PatchVehiclePurchaseInput {
  return {
    ...payload,
    plate: payload.plate ?? null,
    color: payload.color ?? null,
    mileage: payload.mileage ?? null,
    key_number: payload.key_number ?? null,
    registration_certificate_no: payload.registration_certificate_no ?? null,
    first_registration_date: payload.first_registration_date ?? null,
    fuel_type: payload.fuel_type ?? null,
    power_kw: payload.power_kw ?? null,
    tax_basis: payload.tax_basis ?? null,
    seller_invoice_number: payload.seller_invoice_number ?? null,
    ...containedNovaPatch(contained_nova_amount, lastSaved),
  }
}

type Options = {
  purchaseId: string
  payload: CreateVehiclePurchaseInput | null
  isDraft: boolean
  vinInStockId: string | null | undefined
  lastSavedSerialized: RefObject<string | null>
  /** True when the VIN is already in stock, so nothing may be saved. */
  checkVin: () => Promise<boolean>
  /** True when the error is already shown by the VIN field. */
  learnFromError: (error: unknown) => boolean
  onCreated: (purchaseId: string) => void
  onError: (error: unknown) => void
}

/** Runs saves one after another; `isBusy` while one is queued or running. */
export function useSaveQueue() {
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const inFlight = useRef(0)
  const enqueue = useCallback(<T,>(task: () => Promise<T>) => {
    inFlight.current += 1
    const result = queue.current.then(task).finally(() => {
      inFlight.current -= 1
    })
    queue.current = result.catch(() => undefined)
    return result
  }, [])
  const isBusy = useCallback(() => inFlight.current > 0, [])
  return { enqueue, isBusy }
}

/** Creates the purchase on its first save and updates it afterwards. */
function usePurchaseStore() {
  const { mutateAsync: createPurchase } = useCreateVehiclePurchase()
  const { mutateAsync: updatePurchase } = useUpdateVehiclePurchase()
  /** Known before the page has rendered the new id, so a queued save updates instead of creating again. */
  const createdId = useRef('')

  return useCallback(
    async (data: CreateVehiclePurchaseInput, { purchaseId, onCreated, lastSavedSerialized }: Options, onStored: () => void) => {
      const id = purchaseId || createdId.current
      if (id) {
        await updatePurchase({ id, data: toPurchasePatch(data, lastSavedSerialized.current) })
        onStored()
        return
      }
      const created = await createPurchase(data)
      createdId.current = created.id
      onStored()
      onCreated(created.id)
    },
    [createPurchase, updatePurchase],
  )
}

/**
 * Saves the purchase draft 750 ms after the last change, and at once through `flush` before the page is left or the
 * vehicle is received. Only one save runs at a time and it sends the values the form shows at that moment, so a slow
 * first save can neither create a second purchase nor be overtaken by a newer one.
 */
export function usePurchaseAutosave(options: Options) {
  const { purchaseId, payload, isDraft, vinInStockId, lastSavedSerialized } = options
  const { t } = useTranslation('vehicleStock')
  const send = usePurchaseStore()
  const { enqueue, isBusy } = useSaveQueue()
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [failure, setFailure] = useState<{ serialized: string; reason: string } | null>(null)
  // A failed or refused save is not repeated until the input changes; leaving or receiving tries once more.
  const failedSerialized = useRef<string | null>(null)
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })
  const timer = useRef<number | null>(null)

  /** Resolves `false` when the shown values could not be stored; an incomplete form has nothing to send. */
  const saveLatest = useCallback(() => {
    const run = async () => {
      const current = latest.current
      const data = current.payload
      const serialized = JSON.stringify(data)
      if (!current.isDraft || !data || serialized === current.lastSavedSerialized.current) return true
      setSaveStatus('saving')
      failedSerialized.current = null
      try {
        if (await current.checkVin()) {
          failedSerialized.current = serialized
          setSaveStatus('idle')
          return false
        }
        await send(data, current, () => {
          current.lastSavedSerialized.current = serialized
        })
        setSaveStatus('saved')
        return true
      } catch (error) {
        failedSerialized.current = serialized
        setFailure({ serialized, reason: getErrorMessage(error, t('purchase.saveFailed')) })
        if (current.learnFromError(error)) {
          setSaveStatus('idle')
        } else {
          setSaveStatus('error')
          current.onError(error)
        }
        return false
      }
    }
    return enqueue(run)
  }, [enqueue, send, t])

  const clearTimer = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }, [])

  useEffect(() => {
    if (!isDraft || !payload || vinInStockId) return
    const serialized = JSON.stringify(payload)
    if (serialized === lastSavedSerialized.current || serialized === failedSerialized.current) return
    const cancel = scheduleWhenDatesValid(() => void saveLatest(), AUTO_SAVE_DEBOUNCE_MS, (next) => {
      timer.current = next
    })
    return () => {
      cancel()
      clearTimer()
    }
  }, [payload, isDraft, vinInStockId, purchaseId, lastSavedSerialized, saveLatest, clearTimer])

  const flush = useCallback(() => {
    clearTimer()
    return saveLatest()
  }, [clearTimer, saveLatest])

  /** The shown values when they still have to be stored, else null. */
  const unsaved = () => {
    const current = latest.current
    const serialized = JSON.stringify(current.payload)
    return current.isDraft && current.payload && serialized !== current.lastSavedSerialized.current ? serialized : null
  }

  return {
    saveStatus,
    flush,
    hasPendingSave: () =>
      isBusy() || (!latest.current.vinInStockId && ![null, failedSerialized.current].includes(unsaved())),
    saveFailed: () => unsaved() !== null && unsaved() === failedSerialized.current,
    /** Why the values on the form are not stored, if saving them was refused. */
    failureReason: failure && failure.serialized === JSON.stringify(payload) ? failure.reason : null,
  }
}
