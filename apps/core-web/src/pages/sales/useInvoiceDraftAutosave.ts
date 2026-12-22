import * as React from "react"

import type { CreateInvoicePayload, useUpdateInvoice } from "@/api/sales"
import type { Invoice } from "@/api/types"
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave"
import { useInvalidDateFields } from "@/hooks/useInvalidDateFields"
import type { useInvoiceEditor } from "@/hooks/useInvoiceEditor"
import { invoiceLineHasError, invoiceTotalIsNegative } from "@/lib/invoice-line-validation"
import { invoiceEditorLineToPayloadItem } from "./invoice-draft-item-payload"
import { draftSupplyDates, supplyDatePayload } from "./invoice-draft-supply-dates"
import { DRAFT_DATE_FIELDS } from "./invoice-draft-date-fields"

type InvoiceEditor = ReturnType<typeof useInvoiceEditor>
type UpdateInvoiceMutation = ReturnType<typeof useUpdateInvoice>

// Stable identity on purpose: `useDebouncedAutoSave` keeps `shouldSave` in its callback
// dependencies, so a per-render closure would re-arm the debounce timer on every render.
function shouldSaveDraft(payload: CreateInvoicePayload, allowedTaxRates: readonly number[]) {
  return Boolean(
    payload.customerId &&
      payload.items.length > 0 &&
      payload.items.every((item) => !invoiceLineHasError({ ...item, tax_rate: item.taxRate }, allowedTaxRates)) &&
      !invoiceTotalIsNegative(
        payload.items.map((item) => ({
          description: item.description,
          quantity: item.quantity,
          unit_price: item.unitPrice,
          tax_rate: item.taxRate,
        })),
      ),
  )
}

interface UseInvoiceDraftAutosaveOptions {
  invoiceId: string | undefined
  invoice: Invoice | undefined
  editor: InvoiceEditor
  updateInvoiceMutation: UpdateInvoiceMutation
  buildPayload: () => CreateInvoicePayload | null
  draftNotesRef: { current: string | undefined }
  /** Holds autosave back (e.g. while a removed line can still be undone); it resumes when this turns false. */
  paused?: boolean
  /** Without edit permission the draft is only shown: no autosave request (AUT-2380). */
  readOnly?: boolean
}

/**
 * Loads the saved draft into the editor, then saves edits to it.
 * Returns the save status and the controls that finalize uses.
 */
export function useInvoiceDraftAutosave({
  invoiceId,
  invoice,
  editor,
  updateInvoiceMutation,
  buildPayload,
  draftNotesRef,
  paused = false,
  readOnly = false,
}: UseInvoiceDraftAutosaveOptions) {
  // While a date field holds a text that is no date, nothing is saved (AUT-3256).
  const invalidDates = useInvalidDateFields(DRAFT_DATE_FIELDS)
  const blocked = invalidDates.hasInvalid
  const lastSavedRef = React.useRef<string | null>(null)
  const hydratedRef = React.useRef(false)
  /** Inputs as loaded (payload plus the dates the payload does not carry); an invalid state only counts after they change. */
  const loadedInputsRef = React.useRef<string | null>(null)
  const updateMutationRef = React.useRef(updateInvoiceMutation)

  React.useEffect(() => {
    hydratedRef.current = false
    lastSavedRef.current = null
    loadedInputsRef.current = null
    draftNotesRef.current = undefined
  }, [invoiceId, draftNotesRef])

  React.useEffect(() => {
    updateMutationRef.current = updateInvoiceMutation
  })

  React.useEffect(() => {
    if (!invoice || hydratedRef.current) return
    const items = invoice.items.map((item) => ({
      tempId: item.id,
      id: item.id,
      catalog_item_id: item.catalog_item_id ?? undefined,
      sku: item.sku ?? null,
      workshop_task_line_item_id: item.workshop_task_line_item_id ?? undefined,
      description: item.description,
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price),
      tax_rate: Number(item.tax_rate),
      line_discount_type: item.line_discount_type ?? null,
      line_discount_value: item.line_discount_value ?? null,
    }))
    draftNotesRef.current = invoice.notes ?? undefined
    const { supplyDate, supplyDateTo } = draftSupplyDates(invoice)
    editor.hydrateFromSnapshot({
      customer: invoice.customer,
      date: new Date(invoice.date),
      dueDate: new Date(invoice.due_date),
      supplyDate,
      supplyDateTo,
      items,
      allowedTaxRates: invoice.allowed_tax_rates,
    })
    lastSavedRef.current = invoice.customer
      ? JSON.stringify({
          customerId: invoice.customer.id,
          items: items.map(invoiceEditorLineToPayloadItem),
          ...supplyDatePayload(supplyDate, supplyDateTo),
          notes: draftNotesRef.current,
          ...(invoice.internal_notes ? { internalNotes: invoice.internal_notes } : {}),
        })
      : null
    hydratedRef.current = true
  }, [invoice, editor, draftNotesRef])

  const saveDraft = React.useCallback(
    async (payload: CreateInvoicePayload, signal: AbortSignal) => {
      if (!invoiceId) return
      const serialized = JSON.stringify(payload)
      if (serialized === lastSavedRef.current) return

      await updateMutationRef.current.mutateAsync({
        id: invoiceId,
        payload,
        signal,
      })
      lastSavedRef.current = serialized
    },
    [invoiceId],
  )

  const allowedTaxRatesRef = React.useRef(editor.allowedTaxRates)
  React.useEffect(() => {
    allowedTaxRatesRef.current = editor.allowedTaxRates
  }, [editor.allowedTaxRates])
  const shouldSave = React.useCallback(
    (payload: CreateInvoicePayload) => shouldSaveDraft(payload, allowedTaxRatesRef.current),
    [],
  )

  const isValid = editor.isValid
  const enabled = Boolean(!readOnly && invoiceId && invoice?.status === "DRAFT" && invoice.sales_order_id)
  const { saveStatus, triggerAutoSave, clearPendingSave, abortInFlightSave, markIdle, markInvalid } = useDebouncedAutoSave({
    save: saveDraft,
    enabled,
    shouldSave,
  })

  // While paused the latest edits are not saved yet, so the header must not say "saved".
  // Leaving the page in that window flushes them, because the debounce hook drops pending saves on unmount.
  const latestPayloadRef = React.useRef<CreateInvoicePayload | null>(null)
  const flushOnUnmountRef = React.useRef(false)
  React.useEffect(() => {
    flushOnUnmountRef.current = paused && enabled && !blocked
    if (paused) markIdle()
  }, [paused, enabled, blocked, markIdle])
  React.useEffect(
    () => () => {
      const payload = latestPayloadRef.current
      if (!flushOnUnmountRef.current || !payload || !shouldSaveDraft(payload, allowedTaxRatesRef.current)) return
      void saveDraft(payload, new AbortController().signal).catch(() => undefined)
    },
    [saveDraft],
  )

  React.useEffect(() => {
    const payload = buildPayload()
    if (!payload || !hydratedRef.current) return
    latestPayloadRef.current = payload
    const inputs = [payload, editor.date, editor.dueDate]
    loadedInputsRef.current ??= JSON.stringify(inputs)
    if (paused) return
    if (blocked) {
      markInvalid()
      return
    }
    // Held-back input (bad line, empty date) must not leave the header on "saved". A draft that opens
    // already invalid has nothing pending, so it stays idle until the user edits it.
    const serializedInputs = JSON.stringify(inputs)
    if (!isValid) {
      if (serializedInputs !== loadedInputsRef.current) markInvalid()
      else markIdle()
      return
    }
    // Valid inputs are saved next, so "nothing pending" from here on means "equal to the last saved state".
    loadedInputsRef.current = serializedInputs
    triggerAutoSave(payload)
  }, [buildPayload, triggerAutoSave, markInvalid, markIdle, isValid, paused, blocked, editor.date, editor.dueDate])

  return { saveStatus, clearPendingSave, abortInFlightSave, invalidDates, isValid: isValid && !blocked }
}
