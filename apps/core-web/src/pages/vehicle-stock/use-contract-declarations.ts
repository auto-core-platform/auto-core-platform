import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { usePurchaseContract, useSavePurchaseContractDetails } from '@/api/vehicle-purchase-contract'
import type { VehiclePurchase } from '@/api/vehicle-stock'
import { useActionAccess } from '@/features/actions/use-action-access'
import { getErrorMessage } from '@/lib/error-utils'
import { contractFormFrom, contractPayload, type PurchaseContractForm } from './purchase-contract-form'
import { useSaveQueue } from './usePurchaseAutosave'

const SAVE_DEBOUNCE_MS = 750
const NO_DETAILS = {
  payment_way: null,
  loan_open: null,
  loan_bank: null,
  loan_amount: null,
  known_accidents: null,
  known_defects: null,
  key_count: null,
  handed_over_documents: null,
}

const serialize = (form: PurchaseContractForm) => JSON.stringify(contractPayload(form))

/** The shown answers when they differ from the stored ones, else null. */
function unsavedAnswers(typed: PurchaseContractForm | null, saved: string): string | null {
  if (!typed) return null
  const shown = serialize(typed)
  return shown === saved ? null : shown
}

function directPurchaseId(purchase: VehiclePurchase | undefined): string {
  return purchase && (purchase.acquisition_kind ?? 'DIRECT') === 'DIRECT' ? purchase.id : ''
}

/** Saves the typed answers 750 ms after the last change, and at once through `flush`; one save at a time. */
function useDeclarationsAutosave(id: string, typed: PurchaseContractForm | null, storedSerialized: string) {
  const { t } = useTranslation('vehicleStock')
  const { mutateAsync } = useSavePurchaseContractDetails()
  const { enqueue, isBusy } = useSaveQueue()
  const lastSaved = useRef<{ id: string; serialized: string } | null>(null)
  const failed = useRef<string | null>(null)
  const [failure, setFailure] = useState<{ serialized: string; reason: string } | null>(null)

  /** The shown answers when they still have to be stored, else null. */
  const unsaved = () =>
    unsavedAnswers(typed, lastSaved.current?.id === id ? lastSaved.current.serialized : storedSerialized)
  const latest = useRef({ id, typed, unsaved })
  useEffect(() => {
    latest.current = { id, typed, unsaved }
  })

  const timer = useRef<number | null>(null)
  const flush = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    return enqueue(async () => {
      const current = latest.current
      const shown = current.unsaved()
      if (!current.typed || shown === null) return true
      try {
        await mutateAsync({ purchaseId: current.id, details: contractPayload(current.typed) })
        lastSaved.current = { id: current.id, serialized: shown }
        failed.current = null
        return true
      } catch (error) {
        const reason = getErrorMessage(error, t('purchaseContract.saveFailed'))
        failed.current = shown
        setFailure({ serialized: shown, reason })
        toast.error(reason)
        return false
      }
    })
  }, [enqueue, mutateAsync, t])

  const shownNow = typed ? serialize(typed) : null
  useEffect(() => {
    if (shownNow === null || shownNow === failed.current) return
    timer.current = window.setTimeout(() => void flush(), SAVE_DEBOUNCE_MS)
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [shownNow, flush])

  return {
    flush,
    hasPendingSave: () => isBusy() || ![null, failed.current].includes(latest.current.unsaved()),
    saveFailed: () => latest.current.unsaved() !== null && latest.current.unsaved() === failed.current,
    failureReason: failure && failure.serialized === shownNow ? failure.reason : null,
  }
}

/**
 * The seller's answers on the contract card. They save themselves like the rest of the purchase page, so "Einbuchen"
 * and leaving cannot lose a declared loan; `flush` stores what is shown at once (AUT-4509).
 */
export function useContractDeclarations(purchase: VehiclePurchase | undefined) {
  const access = useActionAccess()
  const id = directPurchaseId(purchase)
  const contract = usePurchaseContract(id, id !== '')
  const writable = purchase?.status !== 'CANCELLED' && can(access, 'vehicle_purchase.update')

  // Typed input wins over later refetches, and only for the purchase it was typed on.
  const [edit, setEdit] = useState<{ id: string; form: PurchaseContractForm } | null>(null)
  const typed = edit?.id === id ? edit.form : null
  const stored = contractFormFrom(contract.data?.details ?? NO_DETAILS)
  const form = typed ?? stored

  const saving = useDeclarationsAutosave(id, writable ? typed : null, serialize(stored))

  return {
    contract,
    form,
    change: (patch: Partial<PurchaseContractForm>) => setEdit({ id, form: { ...form, ...patch } }),
    ...saving,
  }
}

export type ContractDeclarations = ReturnType<typeof useContractDeclarations>
