import type { TFunction } from "i18next"

import type { InvoiceEditorItem } from "@/hooks/useInvoiceEditor"
import { invoiceLineErrors, invoiceTaxRateInvalid, invoiceTotalIsNegative } from "@/lib/invoice-line-validation"
import { discountError, type DraftDiscount } from "@/lib/invoice-discount"
import { hasDateOutOfRange } from "@/lib/invoice-date-plausibility"
import { dueBeforeInvoiceDate } from "@/lib/invoice-due-date"
import { supplyDateRangeError } from "./invoice-draft-supply-dates"

interface FinalizeBlockInput {
  customer: unknown
  dueDate: Date | null
  supplyDate: Date | null
  supplyDateTo: Date | null
  items: InvoiceEditorItem[]
  allowedTaxRates: readonly number[]
  /** A date field holds a text that is no date; the dates above still hold the values before it. */
  hasInvalidDate?: boolean
  globalDiscount: DraftDiscount | null
  /** The net the discount on the whole invoice is taken from. */
  discountBase: number
}

type LineBlockKey = "description" | "quantity" | "price" | "taxRate" | "discount"

/** The problem of one line that blocks issuing, or null. */
function lineProblem(item: InvoiceEditorItem, allowedTaxRates: readonly number[]): LineBlockKey | null {
  const errors = invoiceLineErrors(item)
  if (errors.description) return "description"
  if (errors.quantity) return "quantity"
  if (errors.price) return "price"
  if (invoiceTaxRateInvalid(item.tax_rate, allowedTaxRates)) return "taxRate"
  return discountError(item.line_discount_type, item.line_discount_value, item.quantity * item.unit_price) ? "discount" : null
}

/** First line problem as a translation key and the 1-based position it belongs to. */
function lineBlock(items: InvoiceEditorItem[], allowedTaxRates: readonly number[]): { key: LineBlockKey; position: number } | null {
  for (const [index, item] of items.entries()) {
    const key = lineProblem(item, allowedTaxRates)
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
  if (discountError(input.globalDiscount?.type, input.globalDiscount?.value, input.discountBase)) {
    return t("invoices.draft.blockReason.globalDiscount")
  }
  if (invoiceTotalIsNegative(input.items, input.globalDiscount)) return t("invoices.draft.blockReason.totalNegative")
  if (hasDateOutOfRange(input)) return t("invoices.draft.blockReason.dateRange")
  if (dueBeforeInvoiceDate(new Date(), input.dueDate)) return t("invoices.draft.blockReason.dueBeforeDate")
  if (supplyDateRangeError(input.supplyDate, input.supplyDateTo)) return t("invoices.draft.blockReason.supplyRange")
  return null
}
