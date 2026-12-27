import { useState } from 'react'
import { computeDueDate, type VendorPaymentTerms } from '../payment-terms'

/** Due date stored on a saved bill, with the invoice date it was saved for. */
export type SavedBillDueDate = { invoiceDate: string; dueDate: string }

type Params = {
  /** Undefined on a new bill. */
  saved: SavedBillDueDate | undefined
  /** Terms of the supplier the bill was saved with, undefined while loading. */
  savedVendor: VendorPaymentTerms | undefined
  invoiceDate: string
  vendor: VendorPaymentTerms | undefined
}

/** A stored due date that the supplier's terms give was not typed by anyone (AUT-3260). */
function savedByHand({ saved, savedVendor }: Params): string | null {
  if (!saved) return null
  const fromTerms = savedVendor && saved.dueDate === computeDueDate(saved.invoiceDate, savedVendor)
  return fromTerms ? null : saved.dueDate
}

/**
 * Due date of the bill form, the same before and after the draft exists: it follows invoice date and supplier
 * terms until one is typed by hand. For a typed one, `dueSuggestion` offers the date of the terms.
 */
export function useBillDueDate(params: Params) {
  // undefined = untouched, null = follows the terms, string = typed by hand
  const [typed, setDueDate] = useState<string | null | undefined>(undefined)
  const manual = typed === undefined ? savedByHand(params) : typed
  const fromTerms = computeDueDate(params.invoiceDate, params.vendor)
  const dueDate = manual ?? fromTerms
  const dueFollows = manual === null

  /** Due date of an autosave snapshot: a change of the invoice date already carries the new one. */
  const queuedDueDate = (next: { invoiceDate?: string; dueDate?: string }) => {
    if (next.dueDate !== undefined) return { dueDate: next.dueDate, dueFollows: false }
    if (!dueFollows) return { dueDate, dueFollows }
    return { dueDate: computeDueDate(next.invoiceDate ?? params.invoiceDate, params.vendor), dueFollows }
  }

  return {
    dueDate,
    setDueDate,
    isDueDateTyped: !dueFollows,
    dueSuggestion: !dueFollows && params.vendor && fromTerms !== manual ? fromTerms : null,
    queuedDueDate,
  }
}
