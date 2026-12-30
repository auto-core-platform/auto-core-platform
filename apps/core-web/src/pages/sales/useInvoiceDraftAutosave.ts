import * as React from "react"

import { trackInvoiceDraftVersion, useInvoiceDraftConflict, waitForInvoiceDraftSaves } from "@/api/invoice-draft-version"
import type { CreateInvoicePayload, useUpdateInvoice } from "@/api/sales"
import type { Invoice } from "@/api/types"
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave"
import { useInvalidDateFields } from "@/hooks/useInvalidDateFields"
import type { useInvoiceEditor } from "@/hooks/useInvoiceEditor"
import { dueDatePayload } from "@/lib/invoice-due-date"
import { invoiceLineHasError } from "@/lib/invoice-line-validation"
import { globalDiscountPayload, invoiceEditorLineToPayloadItem } from "./invoice-draft-item-payload"
import { draftSupplyDates, supplyDatePayload } from "./invoice-draft-supply-dates"
import { DRAFT_DATE_FIELDS } from "./invoice-draft-date-fields"

type InvoiceEditor = ReturnType<typeof useInvoiceEditor>
type UpdateInvoiceMutation = ReturnType<typeof useUpdateInvoice>

// Stable identity on purpose: `useDebouncedAutoSave` keeps `shouldSave` in its callback
// dependencies, so a per-render closure would re-arm the debounce timer on every render.
// A total below zero never gets here: `isValid` of the editor knows all discounts, the payload does not.
function shouldSaveDraft(payload: CreateInvoicePayload, allowedTaxRates: readonly number[]) {
  return Boolean(
    payload.customerId &&
      payload.items.length > 0 &&
      payload.items.every((item) => !invoiceLineHasError({ ...item, unit_price: item.unitPrice, tax_rate: item.taxRate }, allowedTaxRates)),
  )
}

/**
 * The answer `saveNow` gives without sending anything, or `null` when the draft has to be saved first.
 * A conflict counts before "not editable": the editor still shows input the server does not have.
 */
function settledWithoutSave(state: { conflict: boolean; enabled: boolean; isValid: boolean }): boolean | null {
  if (state.conflict) return false
  if (!state.enabled) return true
  return state.isValid ? null : false
}

/** AUT-4354: where a stored line's price came from, and the group and rule it names under the line. */
function storedPrice({ price_source, price_group_code, price_rule_name }: Invoice['items'][number]) {
  const named = price_source !== 'MANUAL' && price_group_code
  return {
    ...(price_source ? { price_source } : {}),
    ...(named ? { price_note: { groupCode: price_group_code, ruleName: price_rule_name } } : {}),
  }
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
  /** Ends what `paused` waits for, so `saveNow` never sends a removal that could still be undone. */
  endPause?: () => void
  /** Without edit permission the draft is only shown: no autosave request (AUT-2380). */
  readOnly?: boolean
}

/**
 * Loads the saved draft into the editor, then saves edits to it.
 * Returns the save status, whether the editor shows the draft yet (`isLoaded`), and the controls that finalize uses.
 */
export function useInvoiceDraftAutosave({
  invoiceId,
  invoice,
  editor,
  updateInvoiceMutation,
  buildPayload,
  draftNotesRef,
  paused = false,
  endPause,
  readOnly = false,
}: UseInvoiceDraftAutosaveOptions) {
  // While a date field holds a text that is no date, nothing is saved (AUT-3256).
  const invalidDates = useInvalidDateFields(DRAFT_DATE_FIELDS)
  const blocked = invalidDates.hasInvalid
  const lastSavedRef = React.useRef<string | null>(null)
  /**
   * What `saveNow` is sending, while the editor has shown nothing else since: autosave must not send it
   * again, which would abort it. After any other input, going back to it has to replace what waits.
   */
  const sendingNowRef = React.useRef<string | null>(null)
  const hydratedRef = React.useRef(false)
  const [isLoaded, setLoaded] = React.useState(false)
  /** Inputs as loaded (payload plus the dates the payload does not carry); an invalid state only counts after they change. */
  const loadedInputsRef = React.useRef<string | null>(null)
  const updateMutationRef = React.useRef(updateInvoiceMutation)

  // Layout effects: the page never paints the empty editor before the loaded draft.
  React.useLayoutEffect(() => {
    hydratedRef.current = false
    lastSavedRef.current = null
    loadedInputsRef.current = null
    draftNotesRef.current = undefined
  }, [invoiceId, draftNotesRef])

  React.useEffect(() => {
    updateMutationRef.current = updateInvoiceMutation
  })

  React.useLayoutEffect(() => {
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
      gross_unit_price: item.gross_unit_price == null ? null : Number(item.gross_unit_price),
      line_discount_type: item.line_discount_type ?? null,
      line_discount_value: item.line_discount_value ?? null,
      ...storedPrice(item),
    }))
    draftNotesRef.current = invoice.notes ?? undefined
    trackInvoiceDraftVersion(invoice.id, invoice.updatedAt)
    const { supplyDate, supplyDateTo } = draftSupplyDates(invoice)
    // A default due date counts from the draft day, which is not the issue day: only a hand-set one is shown.
    const dueDateManual = Boolean(invoice.due_date_manual)
    const dueDate = dueDateManual ? new Date(invoice.due_date) : null
    const globalDiscount = invoice.global_discount_type
      ? { type: invoice.global_discount_type, value: Number(invoice.global_discount_value) }
      : null
    editor.hydrateFromSnapshot({
      globalDiscount,
      customer: invoice.customer,
      dueDate,
      dueDateManual,
      supplyDate,
      supplyDateTo,
      items,
      allowedTaxRates: invoice.allowed_tax_rates,
    })
    lastSavedRef.current = invoice.customer
      ? JSON.stringify({
          customerId: invoice.customer.id,
          items: items.map(invoiceEditorLineToPayloadItem),
          ...globalDiscountPayload(globalDiscount),
          ...supplyDatePayload(supplyDate, supplyDateTo),
          ...dueDatePayload(dueDateManual, dueDate),
          notes: draftNotesRef.current,
          ...(invoice.internal_notes ? { internalNotes: invoice.internal_notes } : {}),
        })
      : null
    hydratedRef.current = true
    setLoaded(true)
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
  // AUT-3323: after a version conflict nothing more is sent, also not when "reload" unmounts the editor.
  const conflict = useInvoiceDraftConflict(invoiceId ?? "")
  const enabled = Boolean(!conflict && !readOnly && invoiceId && invoice?.status === "DRAFT" && invoice.sales_order_id)
  const { saveStatus, triggerAutoSave, holdSave, flush, coverUnsaved, clearPendingSave, abortInFlightSave, markIdle, markInvalid } = useDebouncedAutoSave({
    save: saveDraft,
    enabled,
    shouldSave,
  })

  React.useEffect(() => {
    if (conflict) clearPendingSave()
  }, [conflict, clearPendingSave])

  // While paused the latest edits are not saved yet, so the header must not say "saved".
  React.useEffect(() => {
    if (paused) markIdle()
  }, [paused, markIdle])

  const forgetSendingUnlessShown = React.useCallback(
    (payload: CreateInvoicePayload, input: { isValid: boolean; blocked: boolean; paused: boolean }) => {
      const saveable = input.isValid && !input.blocked && !input.paused
      if (!saveable || sendingNowRef.current !== JSON.stringify(payload)) sendingNowRef.current = null
    },
    [],
  )

  const autoSave = React.useCallback(
    (payload: CreateInvoicePayload) => {
      // Sending it again would abort the running `saveNow` request.
      if (sendingNowRef.current !== JSON.stringify(payload)) void triggerAutoSave(payload)
    },
    [triggerAutoSave],
  )

  React.useEffect(() => {
    const payload = buildPayload()
    if (!payload || !hydratedRef.current) return
    forgetSendingUnlessShown(payload, { isValid, blocked, paused })
    const inputs = [payload, editor.dueDate]
    loadedInputsRef.current ??= JSON.stringify(inputs)
    if (blocked) {
      markInvalid()
      return
    }
    if (paused) {
      // Not sent yet, but leaving the page now still saves it.
      if (isValid) holdSave(payload)
      else markInvalid()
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
    autoSave(payload)
  }, [buildPayload, forgetSendingUnlessShown, autoSave, holdSave, markInvalid, markIdle, isValid, paused, blocked, editor.dueDate])

  /** Stores what the editor shows now; `false` when the server does not have it (bad input, failed save). */
  const saveNow = React.useCallback(async () => {
    const settled = settledWithoutSave({ conflict: Boolean(conflict), enabled, isValid: isValid && !blocked })
    if (settled !== null) return settled
    endPause?.()
    // Built now: a waiting snapshot can be older than a note that was saved meanwhile.
    const payload = buildPayload()
    if (payload) holdSave(payload)
    sendingNowRef.current = JSON.stringify(payload)
    // Always sent: a running autosave or a note save can have stored something newer than the last payload here.
    lastSavedRef.current = null
    try {
      const saved = await flush()
      await waitForInvoiceDraftSaves(invoiceId ?? "")
      return saved
    } finally {
      sendingNowRef.current = null
    }
  }, [conflict, enabled, isValid, blocked, endPause, buildPayload, holdSave, flush, invoiceId])

  return { saveStatus, saveNow, clearPendingSave, abortInFlightSave, coverUnsaved, invalidDates, isValid: isValid && !blocked, isLoaded }
}
