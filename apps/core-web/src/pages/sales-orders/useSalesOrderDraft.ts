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

/**
 * The live form values (see the save queue), or null when nothing can be saved: invalid lines, or a new order
 * that has no customer or no line yet.
 */
function saveTarget(form: UseFormReturn<SalesOrderForm>, isStored: boolean) {
  const snapshot = form.getValues()
  if (hasInvalidLines(snapshot.items)) return null
  const complete = Boolean(snapshot.customer_id) && snapshot.items.length > 0
  return isStored || complete ? snapshot : null
}

function initialSaved(
  form: UseFormReturn<SalesOrderForm>,
  toPayload: (data: SalesOrderForm) => SalesOrderPayload,
  existingOrderId: string | undefined,
) {
  return existingOrderId ? JSON.stringify(toPayload(form.getValues())) : null
}

type SavedOrder = { id: string; items: { id: string }[] }

/**
 * Updates the stored order, or creates it on the first save (and remembers its id). The create is never aborted and
 * carries an idempotency key, so a repeated request cannot make a second order; the key is renewed once it succeeded.
 */
async function persistDraft(
  orderIdRef: { current: string | null },
  keyRef: { current: string },
  mutations: {
    create: { mutateAsync: (data: SalesOrderPayload & { idempotencyKey?: string }) => Promise<SavedOrder> }
    update: { mutateAsync: (args: { id: string; data: SalesOrderPayload }) => Promise<SavedOrder> }
  },
  payload: SalesOrderPayload,
): Promise<SavedOrder> {
  if (orderIdRef.current) {
    return mutations.update.mutateAsync({ id: orderIdRef.current, data: payload })
  }
  const saved = await mutations.create.mutateAsync({ ...payload, idempotencyKey: keyRef.current })
  orderIdRef.current = saved.id
  keyRef.current = crypto.randomUUID()
  return saved
}

/**
 * Schedules an autosave when the form content changes. `watch` returns new references on every render, so the
 * effect is keyed on the serialized content: otherwise each save (which re-renders) would schedule the next one.
 */
function useAutoSaveOnChange(
  form: UseFormReturn<SalesOrderForm>,
  triggerAutoSave: FlushDeps['triggerAutoSave'],
  markInvalid: () => void,
  contentKey: string,
) {
  const isDirty = form.formState.isDirty
  useEffect(() => {
    if (!isDirty) return
    const values = form.getValues()
    if (hasInvalidLines(values.items)) markInvalid()
    else void triggerAutoSave(values)
  }, [contentKey, isDirty, form, triggerAutoSave, markInvalid])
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
  const createKeyRef = useRef(crypto.randomUUID())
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

  // Saves run one after the other on the live form and are never aborted: leaving the page cannot cancel a
  // request halfway, a new line is not sent twice and a new order is created exactly once, however slow the line.
  const saveDraftNow = useCallback(async () => {
    const snapshot = saveTarget(form, orderIdRef.current !== null)
    if (!snapshot) return
    const payload = toPayload(snapshot)
    const serialized = JSON.stringify(payload)
    if (serialized === lastSavedRef.current) return

    const saved = await persistDraft(orderIdRef, createKeyRef, { create: createMutationRef.current, update: updateMutationRef.current }, payload)
    lastSavedRef.current = recordSavedLines(form, payload, saved.items ?? [])
  }, [toPayload, form])

  const saveDraft = useSerializedSave(saveDraftNow)
  useSaveOnLeave(form, existingOrderId, saveDraft)

  const { saveStatus, triggerAutoSave, markInvalid } = useDebouncedAutoSave<SalesOrderForm>({
    save: saveDraft,
    // A new order is only created once it has a customer and a line; an existing draft keeps
    // saving (e.g. after its last line was removed).
    shouldSave: (snapshot) => Boolean(snapshot.customer_id) && (orderIdRef.current !== null || snapshot.items.length > 0),
  })

  useAutoSaveOnChange(form, triggerAutoSave, markInvalid, JSON.stringify({ customerId, vehicleId, notes, items }))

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
    navigate(orderIdRef.current ? `/sales-orders/${orderIdRef.current}` : '/sales-orders')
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
