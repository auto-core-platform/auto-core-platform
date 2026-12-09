import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import type { UseFormReturn } from 'react-hook-form'
import { useCreateSalesOrder, useDeleteSalesOrder, useUpdateSalesOrder } from '@/api/sales-orders'
import { toast } from 'sonner'
import { i18n } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import { hasInvalidLines, type SalesOrderForm, type SalesOrderPayload } from './sales-order-form'
import { attachSavedItemIds } from './sales-order-item-ids'
import { useSaveOnLeave, useSerializedSave } from './useSalesOrderSaveQueue'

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
  const deleteMutation = useDeleteSalesOrder()
  const orderIdRef = useRef<string | null>(existingOrderId ?? null)
  const lastSavedRef = useRef<string | null>(
    existingOrderId ? JSON.stringify(toPayload(form.getValues())) : null,
  )
  const createMutationRef = useRef(createMutation)
  const updateMutationRef = useRef(updateMutation)
  const deleteMutationRef = useRef(deleteMutation)

  useEffect(() => {
    createMutationRef.current = createMutation
    updateMutationRef.current = updateMutation
    deleteMutationRef.current = deleteMutation
  })

  const customerId = form.watch('customer_id')
  const notes = form.watch('notes')
  const items = form.watch('items')

  // Stored order (detail page): saves run one after the other on the live form and are never aborted, so
  // leaving the page cannot cancel a request halfway or send a new line twice.
  const saveDraftNow = useCallback(async (given: SalesOrderForm, givenSignal: AbortSignal | undefined) => {
    const stored = Boolean(existingOrderId)
    const snapshot = stored ? form.getValues() : given
    const signal = stored ? undefined : givenSignal
    if (stored && hasInvalidLines(snapshot.items)) return
    const payload = toPayload(snapshot)
    const serialized = JSON.stringify(payload)
    if (serialized === lastSavedRef.current) return

    let saved: { id: string; items: { id: string }[] }
    if (orderIdRef.current) {
      saved = await updateMutationRef.current.mutateAsync({
        id: orderIdRef.current,
        data: payload,
        signal,
      })
    } else {
      saved = await createMutationRef.current.mutateAsync({ ...payload, signal })
      orderIdRef.current = saved.id
    }
    // Record what was actually sent (with the new ids merged by position). The payload is a copy
    // taken before the request: the form snapshot is live, so edits made while the request was in
    // flight must stay different from it and get saved.
    const sentItems = payload.items.map((row, index) => ({
      ...row,
      id: row.id ?? saved.items?.[index]?.id,
    }))
    lastSavedRef.current = JSON.stringify({ ...payload, items: sentItems })

    // Keep line ids stable: later saves send them so the server updates instead of recreating.
    const sentRows = payload.items.map(({ id, ...row }) => ({ ...row, order_item_id: id }))
    // One path per row: replacing the whole array would regenerate the row keys and remount the inputs.
    for (const { index, id } of attachSavedItemIds(sentRows, form.getValues('items'), saved.items ?? [])) {
      form.setValue(`items.${index}.order_item_id`, id, { shouldDirty: false })
    }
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
      notes,
      items,
    })
  }, [customerId, notes, items, form.formState.isDirty, triggerAutoSave, markInvalid])

  const finish = async () => {
    if (hasInvalidLines(items)) {
      markInvalid()
      return
    }
    await triggerAutoSave(
      {
        customer_id: customerId,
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

  /** True once the server holds the current lines: flushes a pending save first. */
  const flush = async () => {
    if (hasInvalidLines(form.getValues('items'))) {
      markInvalid()
      return false
    }
    await triggerAutoSave(form.getValues(), { immediate: true })
    return !hasUnsavedEntries()
  }

  // Cancel/back after a draft was created and its lines were removed again: the empty order would
  // stay in the lists with a number, so it is deleted (nothing is lost). Returns false if that failed.
  const discardEmptyDraft = async () => {
    const id = orderIdRef.current
    if (!id || form.getValues('items').length > 0) return true
    try {
      await deleteMutationRef.current.mutateAsync(id)
      orderIdRef.current = null
      return true
    } catch (error) {
      toast.error(getErrorMessage(error, i18n.t('common:documentSave.error')))
      return false
    }
  }

  return { saveStatus, finish, hasUnsavedEntries, discardEmptyDraft, flush }
}
