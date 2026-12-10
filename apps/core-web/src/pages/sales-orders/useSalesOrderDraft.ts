import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import type { UseFormReturn } from 'react-hook-form'
import { useCreateSalesOrder, useUpdateSalesOrder } from '@/api/sales-orders'
import { useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import { hasInvalidLines, type SalesOrderForm, type SalesOrderPayload } from './sales-order-form'
import { recordSavedLines } from './sales-order-item-ids'
import { useDiscardEmptyDraft } from './useSalesOrderDiscardDraft'
import { useSaveOnLeave, useSerializedSave } from './useSalesOrderSaveQueue'

type FlushDeps = {
  markInvalid: () => void
  triggerAutoSave: (snapshot: SalesOrderForm, options?: { immediate?: boolean }) => Promise<void>
  hasUnsavedEntries: () => boolean
}

/** True once the server holds the current lines: flushes a pending save first. */
async function flushDraft(form: UseFormReturn<SalesOrderForm>, deps: FlushDeps) {
  if (hasInvalidLines(form.getValues('items'))) {
    deps.markInvalid()
    return false
  }
  await deps.triggerAutoSave(form.getValues(), { immediate: true })
  return !deps.hasUnsavedEntries()
}

/** Stored order: the live form values and no abort signal (see the save queue); nothing to save while invalid. */
function saveTarget(
  form: UseFormReturn<SalesOrderForm>,
  stored: boolean,
  given: SalesOrderForm,
  givenSignal: AbortSignal | undefined,
) {
  if (!stored) return { snapshot: given, signal: givenSignal }
  const snapshot = form.getValues()
  return hasInvalidLines(snapshot.items) ? null : { snapshot, signal: undefined }
}

function initialSaved(
  form: UseFormReturn<SalesOrderForm>,
  toPayload: (data: SalesOrderForm) => SalesOrderPayload,
  existingOrderId: string | undefined,
) {
  return existingOrderId ? JSON.stringify(toPayload(form.getValues())) : null
}

type SavedOrder = { id: string; items: { id: string }[] }

/** Updates the stored order, or creates it on the first save (and remembers its id). */
async function persistDraft(
  orderIdRef: { current: string | null },
  mutations: {
    create: { mutateAsync: (data: SalesOrderPayload & { signal?: AbortSignal }) => Promise<SavedOrder> }
    update: { mutateAsync: (args: { id: string; data: SalesOrderPayload; signal?: AbortSignal }) => Promise<SavedOrder> }
  },
  payload: SalesOrderPayload,
  signal: AbortSignal | undefined,
): Promise<SavedOrder> {
  if (orderIdRef.current) {
    return mutations.update.mutateAsync({ id: orderIdRef.current, data: payload, signal })
  }
  const saved = await mutations.create.mutateAsync({ ...payload, signal })
  orderIdRef.current = saved.id
  return saved
}

/** Debounced draft autosave for the sales order form, plus the "done" navigation. */
export function useSalesOrderDraft(
  form: UseFormReturn<SalesOrderForm>,
  toPayload: (data: SalesOrderForm) => SalesOrderPayload,
  /** Id of an already stored order (detail page): saves update it from the first edit on. */
  existingOrderId?: string,
) {
  const navigate = useNavigate()
  const createMutation = useCreateSalesOrder()
  const updateMutation = useUpdateSalesOrder()
  const orderIdRef = useRef<string | null>(existingOrderId ?? null)
  const lastSavedRef = useRef<string | null>(initialSaved(form, toPayload, existingOrderId))
  const createMutationRef = useRef(createMutation)
  const updateMutationRef = useRef(updateMutation)

  useEffect(() => {
    createMutationRef.current = createMutation
    updateMutationRef.current = updateMutation
  })

  const customerId = form.watch('customer_id')
  const vehicleId = form.watch('vehicle_id')
  const notes = form.watch('notes')
  const items = form.watch('items')

  // Stored order (detail page): saves run one after the other on the live form and are never aborted, so
  // leaving the page cannot cancel a request halfway or send a new line twice.
  const saveDraftNow = useCallback(async (given: SalesOrderForm, givenSignal: AbortSignal | undefined) => {
    const target = saveTarget(form, Boolean(existingOrderId), given, givenSignal)
    if (!target) return
    const { snapshot, signal } = target
    const payload = toPayload(snapshot)
    const serialized = JSON.stringify(payload)
    if (serialized === lastSavedRef.current) return

    const saved = await persistDraft(orderIdRef, { create: createMutationRef.current, update: updateMutationRef.current }, payload, signal)
    lastSavedRef.current = recordSavedLines(form, payload, saved.items ?? [])
  }, [toPayload, form, existingOrderId])

  const saveDraft = useSerializedSave(saveDraftNow, Boolean(existingOrderId))
  useSaveOnLeave(form, existingOrderId, saveDraft)

  const { saveStatus, triggerAutoSave, markInvalid } = useDebouncedAutoSave<SalesOrderForm>({
    save: saveDraft,
    // A new order is only created once it has a customer and a line; an existing draft keeps
    // saving (e.g. after its last line was removed).
    shouldSave: (snapshot) => Boolean(snapshot.customer_id) && (orderIdRef.current !== null || snapshot.items.length > 0),
  })

  useEffect(() => {
    if (!form.formState.isDirty) return
    if (hasInvalidLines(items)) {
      markInvalid()
      return
    }
    triggerAutoSave({
      customer_id: customerId,
      vehicle_id: vehicleId,
      notes,
      items,
    })
  }, [customerId, vehicleId, notes, items, form.formState.isDirty, triggerAutoSave, markInvalid])

  const finish = async () => {
    if (hasInvalidLines(items)) {
      markInvalid()
      return
    }
    await triggerAutoSave(
      {
        customer_id: customerId,
        vehicle_id: vehicleId,
        notes,
        items,
      },
      { immediate: true },
    )
    if (orderIdRef.current) {
      navigate(`/sales-orders/${orderIdRef.current}`)
      return
    }
    navigate('/sales-orders')
  }

  // Entries the server does not have yet: never saved, or changed since the last confirmed save
  // (pending, in flight or failed saves all leave lastSavedRef behind).
  const hasUnsavedEntries = () => {
    const values = form.getValues()
    if (lastSavedRef.current === null) return values.items.length > 0
    return JSON.stringify(toPayload(values)) !== lastSavedRef.current
  }

  const flush = () => flushDraft(form, { markInvalid, triggerAutoSave, hasUnsavedEntries })

  const discardEmptyDraft = useDiscardEmptyDraft(form, orderIdRef)

  return { saveStatus, finish, hasUnsavedEntries, discardEmptyDraft, flush }
}
