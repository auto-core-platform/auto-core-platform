import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  useCreateVehicleSale,
  useUpdateVehicleSale,
  requestVehicleSaleLine,
  type VehicleSale,
} from '@/api/vehicle-stock'
import { ClientValidationError } from '@/api/api-error'
import { getErrorMessage } from '@/lib/error-utils'
import { shorteningSaveErrorMessage } from '@/lib/vehicle-sale-warranty'
import { storedSaleSerialized, type VehicleSaleDraftFacts } from './vehicle-sale-draft'
import { carLineWithExtras } from './vehicle-sale-lines'
import type { VehicleSaleContractFacts } from './vehicle-sale-contract-form'
import { scheduleWhenDatesValid } from '@/components/ui/date-guard'

const AUTO_SAVE_DEBOUNCE_MS = 750

type CreateSale = ReturnType<typeof useCreateVehicleSale>['mutateAsync']
type UpdateSale = ReturnType<typeof useUpdateVehicleSale>['mutateAsync']

function pickContractFacts(facts: VehicleSaleDraftFacts): VehicleSaleContractFacts {
  return {
    known_defects: facts.known_defects,
    shortening_reason: facts.shortening_reason,
    warranty_excluded: facts.warranty_excluded,
    eu_warranty_notice_shown: facts.eu_warranty_notice_shown,
    previous_owner_count: facts.previous_owner_count,
    handover_items: facts.handover_items,
    payment_method_note: facts.payment_method_note,
    payment_terms_note: facts.payment_terms_note,
    oral_promises: facts.oral_promises,
  }
}

/** Creates the sale on its first save and updates it afterwards. Returns the id of a sale it created. */
async function saveSaleFacts(
  saleId: string,
  saleFacts: VehicleSaleDraftFacts,
  createSale: CreateSale,
  updateSale: UpdateSale,
  carLineId: string | null,
  allowAdditionalDraft: boolean,
): Promise<string | null> {
  if (!saleId) {
    const created = await createSale({
      vehicle_id: saleFacts.vehicle_id,
      customer_id: saleFacts.customer_id,
      // Without a chosen seller the API takes the employee of the signed-in user.
      seller_employee_id: saleFacts.seller_employee_id ?? undefined,
      sale_price: saleFacts.sale_price,
      allow_additional_draft: allowAdditionalDraft || undefined,
      contract_concluded_at: saleFacts.contract_concluded_at ?? undefined,
      handed_over_at: saleFacts.handed_over_at ?? undefined,
      buyer_is_consumer: saleFacts.buyer_is_consumer,
      gewaehrleistung_shortened_negotiated:
        saleFacts.gewaehrleistung_shortened_negotiated,
      gewaehrleistung_note: saleFacts.gewaehrleistung_note,
      garantie_months: saleFacts.garantie_months,
      garantie_terms: saleFacts.garantie_terms,
      ...pickContractFacts(saleFacts),
    })
    return created.id
  }
  // With further positions the sale price is their sum: the typed price belongs to the car's position.
  if (carLineId) {
    await requestVehicleSaleLine(saleId, {
      type: 'update',
      lineId: carLineId,
      data: { unit_price_gross: saleFacts.sale_price },
    })
  }
  await updateSale({
    id: saleId,
    data: {
      customer_id: saleFacts.customer_id,
      seller_employee_id: saleFacts.seller_employee_id,
      sale_price: carLineId ? undefined : saleFacts.sale_price,
      contract_concluded_at: saleFacts.contract_concluded_at,
      handed_over_at: saleFacts.handed_over_at,
      buyer_is_consumer: saleFacts.buyer_is_consumer,
      gewaehrleistung_shortened_negotiated:
        saleFacts.gewaehrleistung_shortened_negotiated,
      gewaehrleistung_note: saleFacts.gewaehrleistung_note,
      garantie_months: saleFacts.garantie_months,
      garantie_terms: saleFacts.garantie_terms,
      ...pickContractFacts(saleFacts),
    },
  })
  return null
}

/** Remembers the last refused save with its reason, and how many saves are queued or running. */
function useSaveOutcome() {
  const { t } = useTranslation('vehicleStock')
  const lastFailedSerialized = useRef<string | null>(null)
  const inFlight = useRef(0)
  const [failure, setFailure] = useState<{ serialized: string; reason: string } | null>(null)

  const markSucceeded = useCallback(() => {
    lastFailedSerialized.current = null
  }, [])
  const markFailed = useCallback(
    (serialized: string, error: unknown) => {
      lastFailedSerialized.current = serialized
      setFailure({ serialized, reason: getErrorMessage(error, t('sale.saveFailed')) })
    },
    [t],
  )
  const track = useCallback((save: Promise<void>) => {
    inFlight.current += 1
    const settled = () => {
      inFlight.current -= 1
    }
    void save.then(settled, settled)
  }, [])

  return { lastFailedSerialized, inFlight, failure, markSucceeded, markFailed, track }
}

/** What the server holds of this sale: its id, the facts last saved and the car's line. */
function useStoredSale(routeSaleId: string, existing: VehicleSale | undefined) {
  const [saleId, setSaleId] = useState(routeSaleId === 'new' ? '' : routeSaleId)
  const saleIdRef = useRef(saleId)
  const lastSavedSerialized = useRef<string | null>(null)
  const hydratedSaleId = useRef<string | null>(null)
  // Set while the sale has further positions: a typed price is saved on the car's line.
  const carLineIdRef = useRef<string | null>(null)

  useEffect(() => {
    carLineIdRef.current = carLineWithExtras(existing)?.id ?? null
  }, [existing])

  /** The page is ahead of the server from here on, so the new sale is not read back into it. */
  const adoptCreated = useCallback((createdId: string) => {
    saleIdRef.current = createdId
    setSaleId(createdId)
    hydratedSaleId.current = createdId
  }, [])
  const markSaved = useCallback((serialized: string) => {
    lastSavedSerialized.current = serialized
  }, [])

  useEffect(() => {
    if (!existing || hydratedSaleId.current === existing.id) return
    hydratedSaleId.current = existing.id
    saleIdRef.current = existing.id
    setSaleId(existing.id)
    lastSavedSerialized.current = storedSaleSerialized(existing)
  }, [existing])

  return { saleId, saleIdRef, carLineIdRef, lastSavedSerialized, adoptCreated, markSaved }
}

/** Saves run one after another, so an older save never overwrites a newer one. Tracks the saved sale and its status. */
function useVehicleSaleSaves(
  routeSaleId: string,
  existing: VehicleSale | undefined,
  onCreated: (saleId: string) => void,
  allowAdditionalDraft: boolean,
) {
  const navigate = useNavigate()
  const { mutateAsync: createSale } = useCreateVehicleSale()
  const { mutateAsync: updateSale } = useUpdateVehicleSale()
  const { saleId, saleIdRef, carLineIdRef, lastSavedSerialized, adoptCreated, markSaved } = useStoredSale(routeSaleId, existing)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [shorteningSaveError, setShorteningSaveError] = useState<string | null>(null)
  const saveQueue = useRef<Promise<void>>(Promise.resolve())
  const { lastFailedSerialized, inFlight, failure, markSucceeded, markFailed, track } = useSaveOutcome()
  /** After a failed save the server may hold that one: its answer can be lost. Then even the last saved values are sent again. */
  const isStored = useCallback(
    (serialized: string) => serialized === lastSavedSerialized.current && lastFailedSerialized.current === null,
    [lastSavedSerialized, lastFailedSerialized],
  )

  const persistSaleFacts = useCallback(async (
    saleFacts: VehicleSaleDraftFacts,
    serialized: string,
  ) => {
    const saveOperation = saveQueue.current.catch(() => undefined).then(async () => {
      // The save before this one may have stored the same values: the timer starts again when the page re-renders meanwhile.
      if (isStored(serialized)) return
      setSaveStatus('saving')
      try {
        const createdId = await saveSaleFacts(saleIdRef.current, saleFacts, createSale, updateSale, carLineIdRef.current, allowAdditionalDraft)
        if (createdId) {
          adoptCreated(createdId)
          onCreated(createdId)
          navigate(`/vehicle-stock/sales/${createdId}`, { replace: true })
        }
        markSaved(serialized)
        markSucceeded()
        setSaveStatus('saved')
        setShorteningSaveError(null)
      } catch (error) {
        markFailed(serialized, error)
        setSaveStatus('error')
        setShorteningSaveError(shorteningSaveErrorMessage(error))
        throw error
      }
    })
    saveQueue.current = saveOperation
    track(saveOperation)
    return saveOperation
  }, [createSale, updateSale, navigate, onCreated, isStored, markSucceeded, markFailed, track, saleIdRef, carLineIdRef, adoptCreated, markSaved, allowAdditionalDraft])

  return {
    saleId,
    saleIdRef,
    saveStatus,
    shorteningSaveError,
    setShorteningSaveError,
    lastSavedSerialized,
    lastFailedSerialized,
    isStored,
    inFlight,
    saveQueue,
    failure,
    persistSaleFacts,
  }
}

export type VehicleSaleDraft = ReturnType<typeof useVehicleSaleAutosave>

/** Saves the sale draft 750 ms after the last change, and on demand before an action that needs the saved facts. */
export function useVehicleSaleAutosave({
  routeSaleId,
  existing,
  facts,
  enabled,
  onCreated,
  allowAdditionalDraft = false,
}: {
  routeSaleId: string
  existing: VehicleSale | undefined
  facts: VehicleSaleDraftFacts
  enabled: boolean
  /** Called with the id of the sale the first save created, before the page moves to its address. */
  onCreated: (saleId: string) => void
  /** The user confirmed a second draft for the same car (AUT-3581). */
  allowAdditionalDraft?: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  const {
    lastSavedSerialized,
    lastFailedSerialized,
    isStored,
    inFlight,
    saveQueue,
    failure,
    persistSaleFacts,
    ...saves
  } = useVehicleSaleSaves(routeSaleId, existing, onCreated, allowAdditionalDraft)
  const { saleId } = saves
  const latest = useRef({ facts, enabled })
  useEffect(() => {
    latest.current = { facts, enabled }
  })
  const saveTimer = useRef<number | null>(null)
  const pendingSave = useRef<Promise<void> | null>(null)

  useEffect(() => {
    if (!enabled) return
    const serialized = JSON.stringify(facts)
    if (isStored(serialized)) return
    let handle: number | null = null
    const cancel = scheduleWhenDatesValid(() => {
      const saveRequest = persistSaleFacts(facts, serialized)
      pendingSave.current = saveRequest
      void saveRequest
        .catch((error) => toast.error(getErrorMessage(error, t('sale.saveFailed'))))
        .finally(() => {
          if (pendingSave.current === saveRequest) pendingSave.current = null
        })
    }, AUTO_SAVE_DEBOUNCE_MS, (next) => {
      handle = next
      saveTimer.current = next
    })
    return () => {
      cancel()
      if (saveTimer.current === handle) saveTimer.current = null
    }
  }, [enabled, facts, saleId, isStored, persistSaleFacts, t])

  /** Cancels a save still inside the debounce window and waits for the one already running. */
  const settlePendingSave = async () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    if (pendingSave.current) await pendingSave.current
  }

  const saveIfChanged = async () => {
    // An unclear price would be sent as null and keep the older stored one, e.g. on the invoice.
    if (Number.isNaN(facts.sale_price)) throw new ClientValidationError(t('sale.priceUnclear'))
    const serialized = JSON.stringify(facts)
    if (!isStored(serialized)) {
      await persistSaleFacts(facts, serialized)
    }
  }

  /** The shown facts when they differ from the stored ones, else null. */
  const unsaved = () => {
    const serialized = JSON.stringify(latest.current.facts)
    return isStored(serialized) ? null : serialized
  }
  const savable = () => (latest.current.enabled ? unsaved() : null)

  /** Stores the shown facts at once, before the page is left; resolves `false` when the save is refused. */
  const flush = async () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    await saveQueue.current.catch(() => undefined)
    const serialized = savable()
    if (serialized === null) return true
    return persistSaleFacts(latest.current.facts, serialized).then(
      () => true,
      () => false,
    )
  }

  return {
    ...saves,
    settlePendingSave,
    saveIfChanged,
    flush,
    hasPendingSave: () => inFlight.current > 0 || ![null, lastFailedSerialized.current].includes(savable()),
    saveFailed: () => savable() !== null && savable() === lastFailedSerialized.current,
    /** An edit of a stored sale that cannot be saved, e.g. the price was emptied. */
    hasUnsavableEdit: () =>
      !latest.current.enabled && lastSavedSerialized.current !== null && unsaved() !== null,
    failureReason: failure && failure.serialized === JSON.stringify(facts) ? failure.reason : null,
  }
}
