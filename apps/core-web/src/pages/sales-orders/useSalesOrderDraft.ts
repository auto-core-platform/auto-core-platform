import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import type { UseFormReturn } from 'react-hook-form'
import { useCreateSalesOrder, useUpdateSalesOrder } from '@/api/sales-orders'
import { useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import { hasInvalidLines, type SalesOrderForm, type SalesOrderPayload } from './sales-order-form'
import { attachSavedItemIds } from './sales-order-item-ids'

/** Debounced draft autosave for the sales order form, plus the "done" navigation. */
export function useSalesOrderDraft(
  form: UseFormReturn<SalesOrderForm>,
  toPayload: (data: SalesOrderForm) => SalesOrderPayload,
) {
  const navigate = useNavigate()
  const createMutation = useCreateSalesOrder()
  const updateMutation = useUpdateSalesOrder()
  const orderIdRef = useRef<string | null>(null)
  const lastSavedRef = useRef<string | null>(null)
  const createMutationRef = useRef(createMutation)
  const updateMutationRef = useRef(updateMutation)

  useEffect(() => {
    createMutationRef.current = createMutation
    updateMutationRef.current = updateMutation
  })

  const customerId = form.watch('customer_id')
  const notes = form.watch('notes')
  const items = form.watch('items')

  const saveDraft = useCallback(async (snapshot: SalesOrderForm, signal: AbortSignal) => {
    const payload = toPayload(snapshot)
    const serialized = JSON.stringify(payload)
    if (serialized === lastSavedRef.current) return

    let saved: { id: string; items: { id: string; tax_rate?: number }[] }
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
      tax_rate: row.tax_rate ?? saved.items?.[index]?.tax_rate,
    }))
    lastSavedRef.current = JSON.stringify({ ...payload, items: sentItems })

    // Keep line ids stable: later saves send them so the server updates instead of recreating.
    const sentRows = payload.items.map(({ id, ...row }) => ({ ...row, order_item_id: id }))
    // One path per row: replacing the whole array would regenerate the row keys and remount the inputs.
    for (const { index, id } of attachSavedItemIds(sentRows, form.getValues('items'), saved.items ?? [])) {
      form.setValue(`items.${index}.order_item_id`, id, { shouldDirty: false })
    }
    // Show the rate the server applied (entity default) on lines that had none, so net/VAT/gross are known.
    sentRows.forEach((row, index) => {
      const rate = saved.items?.[index]?.tax_rate
      if (row.tax_rate === undefined && rate !== undefined && form.getValues(`items.${index}.tax_rate`) === undefined) {
        form.setValue(`items.${index}.tax_rate`, Number(rate), { shouldDirty: false })
      }
    })
  }, [toPayload, form])

  const { saveStatus, triggerAutoSave, markInvalid } = useDebouncedAutoSave<SalesOrderForm>({
    save: saveDraft,
    shouldSave: (snapshot) => Boolean(snapshot.customer_id),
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

  return { saveStatus, finish, hasUnsavedEntries }
}
