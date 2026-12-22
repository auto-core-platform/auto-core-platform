import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  useCreateVehiclePurchase,
  useUpdateVehiclePurchase,
  type CreateVehiclePurchaseInput,
  type PatchVehiclePurchaseInput,
} from '@/api/vehicle-stock'

const AUTO_SAVE_DEBOUNCE_MS = 750

/** An update leaves a missing key unchanged, so an emptied optional field is sent as `null`. */
function toPurchasePatch(payload: CreateVehiclePurchaseInput): PatchVehiclePurchaseInput {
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
  }
}

/**
 * Saves the purchase draft 750 ms after the last change. Only one save runs at a time: input made meanwhile is saved
 * afterwards, so a slow first save can neither create a second purchase nor be overtaken by a newer one.
 */
export function usePurchaseAutosave({
  purchaseId,
  payload,
  isDraft,
  vinInStockId,
  lastSavedSerialized,
  checkVin,
  learnFromError,
  onCreated,
  onError,
}: {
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
}) {
  const { mutateAsync: createPurchase } = useCreateVehiclePurchase()
  const { mutateAsync: updatePurchase } = useUpdateVehiclePurchase(purchaseId)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  // A failed or refused save is not repeated until the input changes.
  const failedSerialized = useRef<string | null>(null)
  const isSaving = saveStatus === 'saving'
  const enabled = isDraft && !vinInStockId

  useEffect(() => {
    if (!enabled || !payload || isSaving) return
    const serialized = JSON.stringify(payload)
    if (serialized === lastSavedSerialized.current || serialized === failedSerialized.current) return
    const handle = window.setTimeout(() => {
      void (async () => {
        setSaveStatus('saving')
        failedSerialized.current = null
        try {
          if (await checkVin()) {
            failedSerialized.current = serialized
            setSaveStatus('idle')
            return
          }
          if (!purchaseId) {
            const created = await createPurchase(payload)
            lastSavedSerialized.current = serialized
            onCreated(created.id)
          } else {
            await updatePurchase(toPurchasePatch(payload))
            lastSavedSerialized.current = serialized
          }
          setSaveStatus('saved')
        } catch (error) {
          failedSerialized.current = serialized
          if (learnFromError(error)) {
            setSaveStatus('idle')
          } else {
            setSaveStatus('error')
            onError(error)
          }
        }
      })()
    }, AUTO_SAVE_DEBOUNCE_MS)
    return () => window.clearTimeout(handle)
  }, [
    payload,
    enabled,
    isSaving,
    purchaseId,
    lastSavedSerialized,
    createPurchase,
    updatePurchase,
    checkVin,
    learnFromError,
    onCreated,
    onError,
  ])

  return saveStatus
}
