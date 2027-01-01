import * as React from "react"
import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import {
  invoiceKeys,
  useFinalizeInvoice,
  type CreateInvoicePayload,
  type FinalizeInvoiceInput,
  type useUpdateInvoice,
} from "@/api/sales"
import { translateSalesApiError } from "@/features/sales/sales-api-error-i18n"
import { useOrderNumberIssue } from "@/pages/sales-orders/customer-order-number"
import { APP_ROUTE_PATHS } from "@/lib/app-route-paths"
import { normalizeApiError } from "@/api/api-error"
import { formatTaxRatePercent } from "@/lib/format"
import { assertFinalizedInvoice } from "@/lib/invoice-finalize"
import { unbilledLinesFromError, type UnbilledLine } from "@/lib/invoice-unbilled-lines"
import { customerFixPath, isCustomerFixError } from "@/lib/invoice-customer-fix"
import { invoiceNumberTakenNotice, type InvoiceNumberTakenNotice } from "@/lib/invoice-number-taken"
import { taxCaseAccountPath } from "@/lib/tax-case-account"
import type { useInvoiceDraftAutosave } from "./useInvoiceDraftAutosave"

type DraftAutosave = ReturnType<typeof useInvoiceDraftAutosave>
type UpdateInvoiceMutation = ReturnType<typeof useUpdateInvoice>

interface UseInvoiceFinalizeOptions {
  invoiceId: string | undefined
  /** The customer picked in the editor. */
  customer: { id: string } | null
  autosave: DraftAutosave
  buildPayload: () => CreateInvoicePayload | null
  updateInvoiceMutation: UpdateInvoiceMutation
  /** AUT-3328: the dialog names unusual dates, so confirming it confirms them. */
  confirmUnusualDates?: boolean
  /** AUT-4910: the recipient asks for an order number and the order has none. */
  orderNumberMissing?: boolean
}

/** AUT-2376: names the invoice line that lacks an accounting mapping for its tax rate. */
function finalizeErrorText(t: TFunction<"sales">, language: string, error: unknown): string {
  const apiError = normalizeApiError(error)
  const { lineNumber, taxRate, taxCase } = apiError?.params ?? {}
  if (apiError?.code === "ACCOUNTING_MAPPING_INCOMPLETE" && lineNumber && taxRate && !taxCase) {
    return t("finalize.mappingIncompleteLine", { line: lineNumber, taxRate: formatTaxRatePercent(String(taxRate), language) })
  }
  return translateSalesApiError(t, error, "errors.generic")
}

function finalizeInput(
  invoiceId: string,
  overrideReason: string | null,
  dropUnbilledQuantity: boolean,
  confirmUnusualDates: boolean,
  payerReferenceOverrideReason: string | undefined,
): FinalizeInvoiceInput {
  if (overrideReason === null && !dropUnbilledQuantity && !confirmUnusualDates && !payerReferenceOverrideReason) return invoiceId
  return {
    invoiceId,
    ...(payerReferenceOverrideReason ? { payerReferenceOverrideReason } : {}),
    ...(overrideReason === null ? {} : { overrideCustomerBlock: true, blockOverrideReason: overrideReason }),
    ...(dropUnbilledQuantity ? { dropUnbilledQuantity } : {}),
    ...(confirmUnusualDates ? { confirmUnusualDates } : {}),
  }
}

/** The finalize dialog and its flow: save the draft, finalize it, then open the invoice. */
export function useInvoiceFinalize({
  invoiceId,
  customer,
  autosave,
  buildPayload,
  updateInvoiceMutation,
  confirmUnusualDates = false,
  orderNumberMissing = false,
}: UseInvoiceFinalizeOptions) {
  const orderNumber = useOrderNumberIssue(orderNumberMissing)
  const { t, i18n } = useTranslation("sales")
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const finalizeInvoiceMutation = useFinalizeInvoice()
  const [finalizeOpen, setFinalizeOpen] = React.useState(false)
  const [finalizeErrorMessage, setFinalizeErrorMessage] = React.useState<string | null>(null)
  const [unbilledLines, setUnbilledLines] = React.useState<UnbilledLine[] | null>(null)
  const [numberTaken, setNumberTaken] = React.useState<InvoiceNumberTakenNotice | null>(null)
  const [accountPath, setAccountPath] = React.useState<string | undefined>()
  const [needsCustomerFix, setNeedsCustomerFix] = React.useState(false)
  const [overrideEnabled, setOverrideEnabled] = React.useState(false)
  const [overrideReason, setOverrideReason] = React.useState("")
  const [isFinalizing, setIsFinalizing] = React.useState(false)
  const isFinalizingRef = React.useRef(false)

  const clearError = () => {
    setFinalizeErrorMessage(null)
    setNumberTaken(null)
    setAccountPath(undefined)
    setNeedsCustomerFix(false)
  }

  const openDialog = () => {
    clearError()
    setUnbilledLines(null)
    setOverrideEnabled(false)
    setOverrideReason("")
    orderNumber.reset()
    setFinalizeOpen(true)
  }

  const handleOpenChange = (open: boolean) => {
    if (isFinalizing) return
    if (!open) {
      clearError()
      setUnbilledLines(null)
      setOverrideEnabled(false)
      setOverrideReason("")
      orderNumber.reset()
    }
    setFinalizeOpen(open)
  }

  const showFinalizeFailure = (finalizeError: unknown) => {
    // AUT-4437: not an error to report; the dialog lists the lines and asks for the confirmation.
    const unbilled = unbilledLinesFromError(finalizeError)
    if (unbilled) {
      setUnbilledLines(unbilled)
      return
    }
    const message = finalizeErrorText(t, i18n.language, finalizeError)
    setFinalizeErrorMessage(message)
    setNumberTaken(invoiceNumberTakenNotice(finalizeError))
    setAccountPath(taxCaseAccountPath(finalizeError))
    setNeedsCustomerFix(isCustomerFixError(finalizeError))
    toast.error(message)
  }

  const handleConfirm = async () => {
    if (isFinalizingRef.current) return

    if (!invoiceId) {
      toast.error(t("finalize.missingCustomer"))
      return
    }

    const blockMessage = !customer
      ? t("finalize.missingCustomer")
      : autosave.saveStatus === "saving"
        ? t("finalize.saving")
        : autosave.saveStatus === "error"
          ? t("finalize.autosaveError")
          : null
    if (blockMessage) {
      toast.error(blockMessage)
      return
    }

    const payload = buildPayload()
    if (!payload) {
      toast.error(t("invoices.draft.incompleteDraft"))
      return
    }

    autosave.clearPendingSave()
    autosave.abortInFlightSave()
    isFinalizingRef.current = true
    setIsFinalizing(true)
    clearError()

    try {
      await updateInvoiceMutation.mutateAsync({
        id: invoiceId,
        payload,
      })

      const finalized = await finalizeInvoiceMutation.mutateAsync(
        finalizeInput(invoiceId, overrideEnabled ? overrideReason.trim() : null, unbilledLines !== null, confirmUnusualDates, orderNumber.override),
      )
      assertFinalizedInvoice(finalized)

      queryClient.setQueryData(invoiceKeys.detail(invoiceId), finalized)
      const detailPath = APP_ROUTE_PATHS.salesInvoiceDetail.replace(":id", invoiceId)
      toast.success(t("invoices.draft.finalizedSuccess"))
      setFinalizeOpen(false)
      navigate(detailPath)
    } catch (finalizeError) {
      showFinalizeFailure(finalizeError)
    } finally {
      isFinalizingRef.current = false
      setIsFinalizing(false)
    }
  }

  return {
    open: finalizeOpen,
    errorMessage: finalizeErrorMessage,
    errorSettingsPath: numberTaken?.settingsPath,
    taxCaseAccountPath: accountPath,
    customerFixPath: needsCustomerFix ? customerFixPath(customer?.id, invoiceId) : undefined,
    unbilledLines,
    overrideEnabled,
    setOverrideEnabled,
    overrideReason,
    setOverrideReason,
    orderNumber,
    isFinalizing,
    isFinalizeBusy: isFinalizing || finalizeInvoiceMutation.isPending,
    openDialog,
    handleOpenChange,
    confirm: () => void handleConfirm(),
  }
}
