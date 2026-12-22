import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  useCreateVehiclePurchase,
  useUpdateVehiclePurchase,
  type CreateVehiclePurchaseInput,
} from '@/api/vehicle-stock'
import { normalizeApiError } from '@/api/api-error'
import { getErrorMessage } from '@/lib/error-utils'

const AUTO_SAVE_DEBOUNCE_MS = 750

type Options = {
  routePurchaseId: string
  payload: CreateVehiclePurchaseInput | null
  isDraft: boolean
  vinInStock: boolean
  checkVin: () => Promise<boolean>
  learnFromError: (error: unknown) => boolean
}

/**
 * Saves the purchase draft 750 ms after the last change, and at once through `flush` before the page is left or the
 * vehicle is received. Saves run one after another and always send the values the form shows at that moment.
 */
export function usePurchaseAutosave(options: Options) {
  const { routePurchaseId, payload, isDraft, vinInStock } = options
  const { t } = useTranslation('vehicleStock')
  const navigate = useNavigate()
  const { mutateAsync: createPurchase } = useCreateVehiclePurchase()
  const { mutateAsync: updatePurchase } = useUpdateVehiclePurchase()
  const [purchaseId, setPurchaseId] = useState(routePurchaseId === 'new' ? '' : routePurchaseId)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [priceError, setPriceError] = useState<string | null>(null)
  const [failure, setFailure] = useState<{ serialized: string; reason: string } | null>(null)
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })
  const purchaseIdRef = useRef(purchaseId)
  const hydratedId = useRef<string | null>(null)
  const lastSaved = useRef<string | null>(null)
  const lastFailed = useRef<string | null>(null)
  const timer = useRef<number | null>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const inFlight = useRef(0)

  const rememberId = useCallback((id: string) => {
    purchaseIdRef.current = id
    hydratedId.current = id
    setPurchaseId(id)
  }, [])

  const send = useCallback(
    async (data: CreateVehiclePurchaseInput) => {
      if (purchaseIdRef.current) {
        await updatePurchase({ id: purchaseIdRef.current, data })
        return
      }
      const created = await createPurchase(data)
      rememberId(created.id)
      navigate(`/vehicle-stock/purchases/${created.id}`, { replace: true })
    },
    [createPurchase, navigate, rememberId, updatePurchase],
  )

  const reportFailure = useCallback(
    (serialized: string, error: unknown) => {
      const message = getErrorMessage(error, t('purchase.saveFailed'))
      setFailure({ serialized, reason: message })
      if (latest.current.learnFromError(error)) {
        setSaveStatus('idle')
        return
      }
      setSaveStatus('error')
      const atPrice = normalizeApiError(error)?.violations.some((v) => v.field === 'purchase_price')
      if (atPrice) setPriceError(message)
      else toast.error(message)
    },
    [t],
  )

  /** Resolves `false` when the shown values could not be stored; an incomplete form has nothing to send. */
  const saveLatest = useCallback(() => {
    const run = async () => {
      const { payload: data, isDraft: draft, checkVin } = latest.current
      const serialized = JSON.stringify(data)
      if (!draft || !data || serialized === lastSaved.current) return true
      setSaveStatus('saving')
      try {
        if (await checkVin()) {
          lastFailed.current = serialized
          setSaveStatus('idle')
          return false
        }
        await send(data)
        lastSaved.current = serialized
        setSaveStatus('saved')
        return true
      } catch (error) {
        lastFailed.current = serialized
        reportFailure(serialized, error)
        return false
      }
    }
    inFlight.current += 1
    const result = queue.current.then(run).finally(() => {
      inFlight.current -= 1
    })
    queue.current = result.catch(() => undefined)
    return result
  }, [reportFailure, send])

  const clearTimer = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }, [])

  useEffect(() => {
    if (!isDraft || !payload || vinInStock) return
    if (JSON.stringify(payload) === lastSaved.current) return
    timer.current = window.setTimeout(() => void saveLatest(), AUTO_SAVE_DEBOUNCE_MS)
    return clearTimer
  }, [payload, isDraft, vinInStock, purchaseId, saveLatest, clearTimer])

  const flush = useCallback(() => {
    clearTimer()
    return saveLatest()
  }, [clearTimer, saveLatest])

  const unsaved = () => {
    const { payload: data, isDraft: draft } = latest.current
    const serialized = JSON.stringify(data)
    return draft && data && serialized !== lastSaved.current ? serialized : null
  }

  /** Stored server values may replace the form only on first load or while nothing typed is waiting. */
  const adopt = useCallback((id: string, stored: CreateVehiclePurchaseInput | null) => {
    const firstLoad = hydratedId.current !== id
    if (!firstLoad && JSON.stringify(latest.current.payload) !== lastSaved.current) return false
    rememberId(id)
    lastSaved.current = JSON.stringify(stored)
    return true
  }, [rememberId])

  return {
    purchaseId,
    saveStatus,
    priceError,
    clearPriceError: () => setPriceError(null),
    adopt,
    flush,
    hasPendingSave: () => inFlight.current > 0 || (!latest.current.vinInStock && ![null, lastFailed.current].includes(unsaved())),
    saveFailed: () => unsaved() !== null && unsaved() === lastFailed.current,
    /** Why the values on the form are not stored, if saving them was refused. */
    failureReason: failure && failure.serialized === JSON.stringify(payload) ? failure.reason : null,
  }
}
