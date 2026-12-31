import { missingPayerReferences } from '@/features/workshop/payer-references'
import type { CheckoutSummaryProps } from '../components/CheckoutSummary'
import type { IssueOverride } from './useWorkshopCheckout.helpers'
import { estimateApprovalGate } from '@/features/workshop/estimate-approval-gate'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  useCreateDraftInvoice,
  useIssueInvoice,
} from '@/api/invoices'
import { useInvoice } from '@/api/sales'
import { useWorkshopOrderVatRates } from '@/api/workshop'
import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { useWorkshopCalculations, type DiscountState } from './useWorkshopCalculations'
import {
  buildWorkshopCheckoutChrome,
  createWorkshopCheckoutEventHandlers,
} from './useWorkshopCheckout.helpers'
import { type CustomerBlockOverridePayload } from '@/components/customers/CustomerBlockOverrideControl'
import { invoiceBlockOf } from '../order-block'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { buildIssueDialogProps, resolveIssueDialogTotals, useIssueConfirmState } from './useIssueConfirmState'
import { getCheckoutBlockReason, getCheckoutCapabilities, hasCreditedInvoice } from './useWorkshopCheckout.logic'
import { useCheckoutInvoiceLink } from './useDraftInvoiceMaintenance'
import { useCheckoutBilling } from './useCheckoutBilling'
import { useCheckoutDiscountPersistence } from './useCheckoutDiscountPersistence'
import { gateInvalidDiscount, hasInvalidDiscount } from '../components/checkout-discount-errors'

export interface UseWorkshopCheckoutOptions {
  order: WorkshopOrder | undefined
  taskLineItemOverrides?: Record<string, WorkshopTask['lineItems']>
  onReopenTask?: (taskId: string) => void
}

export function useWorkshopCheckout({
  order,
  taskLineItemOverrides = {},
  onReopenTask,
}: UseWorkshopCheckoutOptions) {
  const estimateGate = estimateApprovalGate
  const navigate = useNavigate()
  const issueInvoice = useIssueInvoice()

  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false)
  const issueConfirm = useIssueConfirmState()
  const discounts = useCheckoutDiscountDraft()
  const issueBlock = useCheckoutIssueOverride(order)
  const { activeInvoiceId, setCheckoutInvoiceIdOverride, invoiceQuery, ...draftMaintenance } = useCheckoutInvoice(order)
  const { data: fetchedInvoice, isLoading: isInvoiceLoading, isPending: isInvoicePending } = invoiceQuery

  const vatRates = useCheckoutVatRates(order)
  const calculations = useWorkshopCalculations({
    vatRates: vatRates.data,
    orderTasks: order?.tasks,
    taskLineItemOverrides,
    lineDiscountOverrides: discounts.lineDiscountOverrides,
    fetchedInvoice: fetchedInvoice ?? null,
    billedLineItemIds: order?.billedLineItemIds,
    isCheckoutView: isCheckoutOpen,
  })

  const {
    tasks,
    rawTaskTotals,
    checkoutLineRows,
    checkoutLineRowByRowKey,
    groupedCheckoutTasks,
    discountSeedFromInvoice,
    orderGrandTotal,
  } = calculations

  const billing = useCheckoutBilling({
    order,
    taskLineItemOverrides,
    calculations,
    invoice: fetchedInvoice,
    lineDiscountOverrides: discounts.lineDiscountOverrides,
  })
  const {
    subtotal: checkoutSubtotal,
    discountTotal: checkoutDiscountTotal,
    net: checkoutNetTotal,
    tax: checkoutTaxTotal,
    gross: checkoutGrossTotal,
  } = billing

  const isLocked = order?.status === 'INVOICED'
  const discountSave = useCheckoutDiscountPersistence({
    invoiceId: activeInvoiceId,
    fetchedInvoice,
    isLocked,
    overrides: discounts.lineDiscountOverrides,
    rows: checkoutLineRowByRowKey,
    groups: groupedCheckoutTasks,
  })
  const createDraftInvoice = useCreateDraftInvoice(discountSave.saveToNewDrafts)
  const invoiceStatus = fetchedInvoice?.status ?? null

  const {
    canCreateDraftInCheckout: orderAllowsDraft,
    canIssueInvoiceInCheckout: orderAllowsIssue,
    isInvoicedWithLinkedInvoice,
    hasIssuedInvoice,
    primaryCheckoutActionLabel,
  } = getCheckoutCapabilities({
    orderStatus: order?.status,
    activeInvoiceId,
    invoiceStatus,
    orderInvoices: order?.invoices,
    isLocked,
    isCreateDraftPending: createDraftInvoice.isPending,
    isIssuePending: issueInvoice.isPending,
    isCredited: hasCreditedInvoice(order),
  })

  const draftBlockReason = getCheckoutBlockReason({ orderStatus: order?.status, activeInvoiceId, invoiceStatus, tasks })

  const customerBlock = invoiceBlockOf(order)
  const invalidDiscount = hasInvalidDiscount(
    groupedCheckoutTasks,
    discounts.taskDiscountOverrides,
    isLocked,
    discounts.invalidInvoiceDiscount,
  )
  const gate = gateInvalidDiscount(invalidDiscount, {
    canCreate: orderAllowsDraft && draftBlockReason?.kind !== 'noLines',
    canIssue: orderAllowsIssue,
    issueBlocked: issueBlock.blockedBy(customerBlock.blockLevel),
  })
  const canCreateDraftInCheckout = gate.canCreate

  const handlers = createWorkshopCheckoutEventHandlers({
    navigate,
    activeInvoiceId,
    isInvoicedWithLinkedInvoice,
    setIsCheckoutOpen,
    setIsIssueConfirmOpen: issueConfirm.setIsOpen,
    setIsIssueConfirming: issueConfirm.setIsConfirming,
    setIssueMissingFields: issueConfirm.setMissingFields,
    setIssueSettingsNotice: issueConfirm.setSettingsNotice,
    canCreateDraftInCheckout,
    canIssueInvoiceInCheckout: gate.canIssue,
    orderId: order?.id,
    createDraftInvoice,
    estimateGate,
    setCheckoutInvoiceIdOverride,
    fetchedInvoice,
    lineDiscountOverrides: discounts.lineDiscountOverrides,
    checkoutLineRowByRowKey,
    checkoutLineRows,
    discountSeedFromInvoice,
    updateInvoiceDiscount: { mutateAsync: discountSave.saveForIssue },
    beginIssueRequest: issueConfirm.beginRequest,
    endIssueRequest: issueConfirm.endRequest,
    issueInvoice,
    issueOverride: issueBlock.combined,
    clearIssueOverride: issueBlock.clearOverride,
    regenerateDraft: draftMaintenance.handleRegenerateDraft,
    setExpandedTaskGroups: discounts.setExpandedTaskGroups,
    setTaskDiscountOverrides: discounts.setTaskDiscountOverrides,
    setLineDiscountOverrides: discounts.setLineDiscountOverrides,
    onReopenTask,
    requestDiscountSave: discountSave.requestSave,
    invoiceDiscountSettled: discountSave.invoiceDiscountSettled,
  })

  const { footerProps } = buildWorkshopCheckoutChrome({
    isCheckoutOpen,
    activeInvoiceId,
    fetchedInvoice,
    primaryCheckoutActionLabel,
    handlers,
    isInvoiceLoading,
    isLocked,
    canCreateDraftInCheckout,
    draftBlockReason,
    canIssueInvoiceInCheckout: orderAllowsIssue,
    createDraftPending: createDraftInvoice.isPending,
    issuePending: issueInvoice.isPending,
    groupedCheckoutTasks,
    expandedTaskGroups: discounts.expandedTaskGroups,
    taskDiscountOverrides: discounts.taskDiscountOverrides,
    totals: billing,
    shopSuppliesError: billing.previewError,
    onRetryShopSupplies: billing.retryPreview,
    customerBlockLevel: customerBlock.blockLevel,
    customerBlockReason: customerBlock.blockReason,
    onIssueOverrideChange: issueBlock.setOverride,
    issueBlocked: gate.issueBlocked,
    payer: issueBlock.payer,
    overrideKey: checkoutCustomerKey(order),
    onCommitDiscounts: discountSave.requestSave,
  })

  return {
    tasks,
    rawTaskTotals,
    calculations,
    activeInvoiceId,
    fetchedInvoice,
    isInvoiceLoading,
    isInvoicePending,
    hasIssuedInvoice,
    isInvoicedWithLinkedInvoice,
    isCheckoutOpen,
    setIsCheckoutOpen,
    closeCheckout: handlers.closeCheckout,
    expandedTaskGroups: discounts.expandedTaskGroups,
    taskDiscountOverrides: discounts.taskDiscountOverrides,
    lineDiscountOverrides: discounts.lineDiscountOverrides,
    primaryCheckoutActionLabel,
    canCreateDraftInCheckout,
    /** What the order allows; an invalid discount only blocks the actions, so no hint of the page jumps. */
    canIssueInvoiceInCheckout: orderAllowsIssue,
    /** AUT-4063: "Abrechnen und kassieren" creates and issues too, so it is blocked with this. */
    invalidDiscount,
    createDraftPending: createDraftInvoice.isPending,
    /** Stores typed discounts on the new draft; "Abrechnen und kassieren" creates it with this too (AUT-4738). */
    createDraftInvoice,
    issuePending: issueInvoice.isPending,
    checkoutSubtotal,
    checkoutDiscountTotal,
    checkoutNetTotal,
    checkoutTaxTotal,
    checkoutGrossTotal,
    orderGrandTotal,
    groupedCheckoutTasks,
    handleCheckoutAction: handlers.handleCheckoutAction,
    handleCreateDraftInCheckout: handlers.handleCreateDraftInCheckout,
    handleIssueInvoiceInCheckout: handlers.handleIssueInvoiceInCheckout,
    ...draftMaintenance,
    handleRegenerateDraft: () => discountSave.saveAround(draftMaintenance.handleRegenerateDraft),
    discountLeaveDialogProps: discountSave.leaveDialogProps,
    handlePreviewDraft: discountSave.preview.openPreview,
    draftPreviewPending: discountSave.preview.saving,
    draftPreviewDialogProps: discountSave.preview.dialogProps,
    issueDialogProps: buildIssueDialogProps({
      isOpen: issueConfirm.isOpen,
      isConfirming: issueConfirm.isConfirming,
      issuePending: issueInvoice.isPending,
      missingFields: issueConfirm.missingFields,
      settingsNotice: issueConfirm.settingsNotice,
      invoice: fetchedInvoice,
      totals: resolveIssueDialogTotals(fetchedInvoice, {
        discount: checkoutDiscountTotal,
        net: checkoutNetTotal,
        tax: checkoutTaxTotal,
        gross: checkoutGrossTotal,
      }),
      onCancel: handlers.cancelIssueInvoice,
      onConfirm: handlers.confirmIssueInvoice,
    }),
    requestIssueInvoice: handlers.requestIssueInvoice,
    confirmIssueInvoice: handlers.confirmIssueInvoice,
    cancelIssueInvoice: handlers.cancelIssueInvoice,
    handleToggleGroup: handlers.handleToggleGroup,
    handleTaskDiscountValueChange: handlers.handleTaskDiscountValueChange,
    handleLineDiscountTypeChange: handlers.handleLineDiscountTypeChange,
    handleLineDiscountValueChange: handlers.handleLineDiscountValueChange,
    handleReopenTask: handlers.handleReopenTask,
    footerProps: {
      ...footerProps,
      costBearers: billing.costBearers,
      orderInvoices: order?.invoices,
      onRetryVatRates: vatRates.onRetry,
      onSaveInvoiceDiscount: discountSave.saveInvoiceDiscount,
      onInvoiceDiscountInvalid: discounts.setInvalidInvoiceDiscount,
    },
  }
}

/** The invoice the checkout works on: which one it is, and its data. */
function useCheckoutInvoice(order: WorkshopOrder | undefined) {
  const link = useCheckoutInvoiceLink(order)
  const invoiceQuery = useInvoice(link.activeInvoiceId ?? '')
  return { ...link, invoiceQuery }
}

/** The server's rates per line type, and a reload once they failed to load. */
function useCheckoutVatRates(order: WorkshopOrder | undefined) {
  const { data, isError, refetch } = useWorkshopOrderVatRates(order?.id)
  return { data, onRetry: isError ? () => void refetch() : undefined }
}

function useCheckoutDiscountDraft() {
  const [expandedTaskGroups, setExpandedTaskGroups] = useState<Record<string, boolean>>({})
  const [taskDiscountOverrides, setTaskDiscountOverrides] = useState<Record<string, string>>({})
  const [lineDiscountOverrides, setLineDiscountOverrides] = useState<Record<string, DiscountState>>({})
  const [invalidInvoiceDiscount, setInvalidInvoiceDiscount] = useState(false)
  return {
    invalidInvoiceDiscount,
    setInvalidInvoiceDiscount,
    expandedTaskGroups,
    setExpandedTaskGroups,
    taskDiscountOverrides,
    setTaskDiscountOverrides,
    lineDiscountOverrides,
    setLineDiscountOverrides,
  }
}

const NOTHING_MISSING = { orderNumber: false, approval: false }

function combineIssueOverrides(
  block: CustomerBlockOverridePayload | undefined,
  payerReason: string,
): IssueOverride | undefined {
  if (!payerReason) return block
  return { ...block, payerReferenceOverrideReason: payerReason }
}

/** `true` is the customer block; `payerReferences` names the missing numbers of the payer (AUT-4588). */
function issueBlockedBy(
  blockLevel: string | null | undefined,
  override: CustomerBlockOverridePayload | undefined,
  missing: typeof NOTHING_MISSING,
  payerReason: string,
): CheckoutSummaryProps['issueBlocked'] {
  if (issueNeedsOverride(blockLevel, override)) return true
  if ((missing.orderNumber || missing.approval) && !payerReason) return 'payerReferences'
  return false
}

function issueNeedsOverride(
  blockLevel: string | null | undefined,
  override: CustomerBlockOverridePayload | undefined,
): boolean {
  return isCustomerBlocked(blockLevel) && !override
}

function checkoutCustomerKey(order: WorkshopOrder | undefined): string {
  return `${order?.id ?? ''}:${order?.customer?.id ?? ''}`
}

function useCheckoutIssueOverride(order: WorkshopOrder | undefined) {
  const [override, setOverride] = useState<CustomerBlockOverridePayload | undefined>()
  const [payerReason, setPayerReason] = useState('')
  const key = checkoutCustomerKey(order)
  const missing = order ? missingPayerReferences(order) : NOTHING_MISSING
  const [seenKey, setSeenKey] = useState(key)
  if (seenKey !== key) {
    setSeenKey(key)
    setOverride(undefined)
    setPayerReason('')
  }
  return {
    setOverride,
    payer: { missing, onReasonChange: setPayerReason },
    blockedBy: (blockLevel: string | null | undefined) => issueBlockedBy(blockLevel, override, missing, payerReason),
    /** Both overrides as the issue request sends them. */
    combined: combineIssueOverrides(override, payerReason),
    clearOverride: () => {
      setOverride(undefined)
      setPayerReason('')
    },
  }
}
