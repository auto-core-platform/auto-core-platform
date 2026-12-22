import type { TFunction } from "i18next"

import type { InvoiceEditorItem } from "@/hooks/useInvoiceEditor"
import { invoiceLineErrors, invoiceTaxRateInvalid, invoiceTotalIsNegative } from "@/lib/invoice-line-validation"
import { dueBeforeInvoiceDate } from "@/lib/invoice-due-date"
import { supplyDateRangeError } from "./invoice-draft-supply-dates"

interface FinalizeBlockInput {
  customer: unknown
  date: Date | null
  dueDate: Date | null
  supplyDate: Date | null
  supplyDateTo: Date | null
  items: InvoiceEditorItem[]
  allowedTaxRates: readonly number[]
  /** A date field holds a text that is no date; the dates above still hold the values before it. */
  hasInvalidDate?: boolean
}

type LineBlockKey = "description" | "quantity" | "taxRate"

/** First line problem as a translation key and the 1-based position it belongs to. */
function lineBlock(items: InvoiceEditorItem[], allowedTaxRates: readonly number[]): { key: LineBlockKey; position: number } | null {
  for (const [index, item] of items.entries()) {
    const errors = invoiceLineErrors(item)
    const key: LineBlockKey | null = errors.description
      ? "description"
      : errors.quantity
        ? "quantity"
        : invoiceTaxRateInvalid(item.tax_rate, allowedTaxRates)
          ? "taxRate"
          : null
    if (key) return { key, position: index + 1 }
  }
  return null
}

/** Why the draft cannot be issued yet, as one short user-fixable line; null when nothing blocks it. */
export function invoiceFinalizeBlockReason(input: FinalizeBlockInput, t: TFunction<"sales">): string | null {
  if (input.hasInvalidDate) return t("invoices.draft.blockReason.invalidDate")
  if (!input.customer) return t("invoices.draft.blockReason.customer")
  if (input.items.length === 0) return t("invoices.draft.blockReason.noLines")
  const line = lineBlock(input.items, input.allowedTaxRates)
  if (line) return t(`invoices.draft.blockReason.${line.key}`, { position: line.position })
  if (invoiceTotalIsNegative(input.items)) return t("invoices.draft.blockReason.totalNegative")
  if (!input.date) return t("invoices.draft.blockReason.date")
  if (!input.dueDate) return t("invoices.draft.blockReason.dueDate")
  if (dueBeforeInvoiceDate(input.date, input.dueDate)) return t("invoices.draft.blockReason.dueBeforeDate")
  if (supplyDateRangeError(input.supplyDate, input.supplyDateTo)) return t("invoices.draft.blockReason.supplyRange")
  return null
}
