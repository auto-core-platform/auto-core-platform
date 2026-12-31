import type { CheckoutSummaryProps } from '../components/CheckoutSummary'
import { toast } from 'sonner'
import { requestExtraWork } from '@/features/workshop/extra-work'
import type { InvoiceSettingsNotice } from '@/lib/invoice-settings-notice'
import { runAfterSave } from '@/components/document-save/runAfterSave'
import { i18n } from '@/lib/i18n'
import type { CustomerBlockOverridePayload } from '@/components/customers/CustomerBlockOverrideControl'
import type { NavigateFunction } from 'react-router-dom'
import type { Invoice } from '@/api/types'
import type { MissingCustomerField } from '@/lib/customer-identity-error'
import type { EstimateApprovalGate } from '@/features/workshop/estimate-approval-store'
import type { GroupedCheckoutTask } from './useWorkshopCalculations'
import type { DiscountState } from './useWorkshopCalculations'
import type { CheckoutFooterProps } from '../components/CheckoutFooter'
import { fixedInvoiceTotals } from '../components/checkout-vat'
import {
  buildCheckoutFooterProps,
  computeTaskLineDiscountOverrides,
  computeUpdatedLineDiscountType,
  computeUpdatedLineDiscountValue,
  executeCreateDraftInvoice,
  executeIssueInvoiceWithDiscounts,
  saveDiscountsBeforeIssueDialog,
  type DraftBlockReason,
} from './useWorkshopCheckout.logic'

/** AUT-4588: the reasons to issue anyway, as the issue request takes them. */
export type IssueOverride = {
  overrideCustomerBlock?: true
  blockOverrideReason?: string
  payerReferenceOverrideReason?: string
}

export function createWorkshopCheckoutEventHandlers(params: {
  navigate: NavigateFunction
  activeInvoiceId: string | null | undefined
  isInvoicedWithLinkedInvoice: boolean
  setIsCheckoutOpen: React.Dispatch<React.SetStateAction<boolean>>
  setIsIssueConfirmOpen: React.Dispatch<React.SetStateAction<boolean>>
  setIsIssueConfirming: React.Dispatch<React.SetStateAction<boolean>>
  setIssueMissingFields: (fields: MissingCustomerField[]) => void
  setIssueSettingsNotice: (notice: InvoiceSettingsNotice | null) => void
  canCreateDraftInCheckout: boolean
  canIssueInvoiceInCheckout: boolean
  orderId: string | undefined
  createDraftInvoice: {
    mutateAsync: (
      input: string | { orderId: string; estimateOverrideReason?: string },
    ) => Promise<Invoice & { invoices?: unknown[] }>
  }
  estimateGate?: EstimateApprovalGate
  setCheckoutInvoiceIdOverride: React.Dispatch<React.SetStateAction<string | null>>
  fetchedInvoice: Invoice | null | undefined
  lineDiscountOverrides: Record<string, DiscountState>
  checkoutLineRowByRowKey: Map<string, { lineItem: { id: string } }>
  checkoutLineRows: Array<{ taskId: string; rowKey: string }>
  discountSeedFromInvoice: Record<string, DiscountState>
  updateInvoiceDiscount: {
    mutateAsync: (args: {
      invoiceId: string
      payload: {
        lineItems: import('./useWorkshopCheckout.logic').InvoiceLineDiscountUpdate[]
      }
    }) => Promise<unknown>
  }
  beginIssueRequest: () => boolean
  endIssueRequest: () => void
  issueInvoice: {
    mutateAsync: (
      input:
        | string
        | ({ invoiceId: string } & IssueOverride),
    ) => Promise<Invoice>
  }
  issueOverride?: IssueOverride
  clearIssueOverride?: () => void
  /** Rebuilds the draft once extra work that stopped the issue is settled (AUT-3871). */
  regenerateDraft?: () => Promise<void>
  setExpandedTaskGroups: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  setTaskDiscountOverrides: React.Dispatch<React.SetStateAction<Record<string, string>>>
  setLineDiscountOverrides: React.Dispatch<React.SetStateAction<Record<string, DiscountState>>>
  onReopenTask?: (taskId: string) => void
  /** AUT-4046: stores the discounts after the next render. */
  requestDiscountSave: () => void
  /** AUT-4064: resolves once a running invoice discount is stored; false when it was refused. */
  invoiceDiscountSettled?: () => Promise<boolean>
}) {
  const handleCheckoutAction = () => {
    if (params.isInvoicedWithLinkedInvoice && params.activeInvoiceId) {
      params.navigate(`/sales/invoices/${params.activeInvoiceId}`)
      return
    }
    params.setIsCheckoutOpen((previous) => !previous)
  }

  const createDraft = async (reason?: string): Promise<void> => {
    if (!params.canCreateDraftInCheckout || !params.orderId) return
    const gate = params.estimateGate
    const orderId = params.orderId
    const resume = (text?: string) => createDraft(text ?? '')
    // Ask before sending, so the refusal of the server stays a backstop.
    if (reason === undefined && gate && (await gate.intercept(orderId, resume))) return
    const id = await executeCreateDraftInvoice(
      orderId,
      params.createDraftInvoice,
      gate && {
        reason: reason || undefined,
        onNotApproved: (estimateNumber) => void gate.request({ orderId, estimateNumber, resume }),
        retry: () => void createDraft(''),
      },
    )
    if (id) params.setCheckoutInvoiceIdOverride(id)
  }
  const handleCreateDraftInCheckout = () => createDraft()

  const handleIssueInvoiceInCheckout = async (override?: IssueOverride): Promise<boolean> => {
    if (!params.activeInvoiceId || !params.canIssueInvoiceInCheckout) return false
    const issued = await executeIssueInvoiceWithDiscounts({
      activeInvoiceId: params.activeInvoiceId,
      fetchedInvoice: params.fetchedInvoice,
      lineDiscountOverrides: params.lineDiscountOverrides,
      checkoutLineRowByRowKey: params.checkoutLineRowByRowKey,
      updateInvoiceDiscount: params.updateInvoiceDiscount,
      issueInvoice: params.issueInvoice,
      override: override ?? params.issueOverride,
      onCustomerIncomplete: params.setIssueMissingFields,
      onSettingsNotice: params.setIssueSettingsNotice,
      onExtraWork: (conflict) => {
        const orderId = params.orderId
        if (!orderId) return
        params.setIsIssueConfirmOpen(false)
        void requestExtraWork({ orderId, conflict, resume: () => void params.regenerateDraft?.() })
      },
    })
    if (issued) params.clearIssueOverride?.()
    return issued
  }

  // Issuing is irreversible: the button only opens the confirmation, the dialog confirm issues.
  const requestIssueInvoice = async () => {
    if (!params.activeInvoiceId || !params.canIssueInvoiceInCheckout) {
      toast.error(i18n.t('checkout.toast.issueUnavailable', { ns: 'workshop' }))
      return
    }
    // Save first, then open the confirmation; a second click while saving joins the same request.
    if (!params.beginIssueRequest()) return
    const activeInvoiceId = params.activeInvoiceId
    await runAfterSave(
      async () =>
        ((await params.invoiceDiscountSettled?.()) ?? true) &&
        saveDiscountsBeforeIssueDialog({
          activeInvoiceId,
          fetchedInvoice: params.fetchedInvoice,
          lineDiscountOverrides: params.lineDiscountOverrides,
          checkoutLineRowByRowKey: params.checkoutLineRowByRowKey,
          updateInvoiceDiscount: params.updateInvoiceDiscount,
        }),
      () => params.setIsIssueConfirmOpen(true),
    ).finally(params.endIssueRequest)
  }

  const confirmIssueInvoice = async () => {
    // Covers the whole discount-save-then-issue chain so the dialog cannot be cancelled mid-way.
    params.setIsIssueConfirming(true)
    params.setIssueMissingFields([])
    params.setIssueSettingsNotice(null)
    try {
      const issued = await handleIssueInvoiceInCheckout()
      if (!issued) return
      params.setIsIssueConfirmOpen(false)
      // The billing is done: the page shows the invoice in the side column and "Rechnung öffnen".
      params.setIsCheckoutOpen(false)
    } finally {
      params.setIsIssueConfirming(false)
    }
  }

  const cancelIssueInvoice = () => {
    params.setIssueMissingFields([])
    params.setIssueSettingsNotice(null)
    params.setIsIssueConfirmOpen(false)
  }

  const handleToggleGroup = (taskId: string) => {
    params.setExpandedTaskGroups((previous) => ({
      ...previous,
      [taskId]: !previous[taskId],
    }))
  }

  const handleTaskDiscountValueChange = (taskId: string, value: string) => {
    params.setTaskDiscountOverrides((previous) => ({
      ...previous,
      [taskId]: value,
    }))
    params.setLineDiscountOverrides((previous) =>
      computeTaskLineDiscountOverrides(
        taskId,
        value,
        params.checkoutLineRows,
        previous,
      ),
    )
  }

  const handleLineDiscountTypeChange = (rowKey: string, value: string) => {
    params.setLineDiscountOverrides((previous) =>
      computeUpdatedLineDiscountType(
        rowKey,
        value,
        previous,
        params.discountSeedFromInvoice,
      ),
    )
    params.requestDiscountSave()
  }

  const handleLineDiscountValueChange = (rowKey: string, value: string) => {
    params.setLineDiscountOverrides((previous) =>
      computeUpdatedLineDiscountValue(
        rowKey,
        value,
        previous,
        params.discountSeedFromInvoice,
      ),
    )
  }

  const handleReopenTask = (taskId: string) => {
    params.setIsCheckoutOpen(false)
    params.onReopenTask?.(taskId)
  }

  const closeCheckout = () => params.setIsCheckoutOpen(false)

  return {
    handleCheckoutAction,
    handleCreateDraftInCheckout,
    handleIssueInvoiceInCheckout,
    requestIssueInvoice,
    confirmIssueInvoice,
    cancelIssueInvoice,
    handleToggleGroup,
    handleTaskDiscountValueChange,
    handleLineDiscountTypeChange,
    handleLineDiscountValueChange,
    handleReopenTask,
    closeCheckout,
  }
}

export function buildWorkshopCheckoutChrome(params: {
  isCheckoutOpen: boolean
  activeInvoiceId: string | null | undefined
  fetchedInvoice: Invoice | null | undefined
  primaryCheckoutActionLabel: string
  handlers: ReturnType<typeof createWorkshopCheckoutEventHandlers>
  isInvoiceLoading: boolean
  isLocked: boolean
  canCreateDraftInCheckout: boolean
  draftBlockReason: DraftBlockReason | null
  canIssueInvoiceInCheckout: boolean
  createDraftPending: boolean
  issuePending: boolean
  groupedCheckoutTasks: GroupedCheckoutTask[]
  expandedTaskGroups: Record<string, boolean>
  taskDiscountOverrides: Record<string, string>
  totals: CheckoutFooterProps['totals']
  shopSuppliesError?: boolean
  onRetryShopSupplies?: () => void
  customerBlockLevel?: string | null
  customerBlockReason?: string | null
  onIssueOverrideChange?: (payload: CustomerBlockOverridePayload | undefined) => void
  issueBlocked?: CheckoutSummaryProps['issueBlocked']
  payer?: CheckoutFooterProps['payer']
  overrideKey?: string
  onCommitDiscounts?: () => void
}): { footerProps: CheckoutFooterProps } {
  const footerProps = buildCheckoutFooterProps({
    isCheckoutOpen: params.isCheckoutOpen,
    primaryActionLabel: params.primaryCheckoutActionLabel,
    onPrimaryAction: params.handlers.handleCheckoutAction,
    onClose: params.handlers.closeCheckout,
    activeInvoiceId: params.activeInvoiceId,
    fetchedInvoice: params.fetchedInvoice,
    isInvoiceLoading: params.isInvoiceLoading,
    isLocked: params.isLocked,
    canCreateDraftInCheckout: params.canCreateDraftInCheckout,
    draftBlockReason: params.draftBlockReason,
    canIssueInvoiceInCheckout: params.canIssueInvoiceInCheckout,
    createDraftPending: params.createDraftPending,
    issuePending: params.issuePending,
    groupedCheckoutTasks: params.groupedCheckoutTasks,
    expandedTaskGroups: params.expandedTaskGroups,
    taskDiscountOverrides: params.taskDiscountOverrides,
    totals: params.totals,
    shopSuppliesError: params.shopSuppliesError,
    onRetryShopSupplies: params.onRetryShopSupplies,
    onToggleGroup: params.handlers.handleToggleGroup,
    onTaskDiscountValueChange: params.handlers.handleTaskDiscountValueChange,
    onLineDiscountTypeChange: params.handlers.handleLineDiscountTypeChange,
    onLineDiscountValueChange: params.handlers.handleLineDiscountValueChange,
    onCreateDraftInvoice: () => void params.handlers.handleCreateDraftInCheckout(),
    onIssueInvoice: params.handlers.requestIssueInvoice,
    customerBlockLevel: params.customerBlockLevel,
    customerBlockReason: params.customerBlockReason,
    onIssueOverrideChange: params.onIssueOverrideChange,
    issueBlocked: params.issueBlocked,
    payer: params.payer,
    overrideKey: params.overrideKey,
    onCommitDiscounts: params.onCommitDiscounts,
    onReopenTask: params.handlers.handleReopenTask,
    fixedTotals: fixedInvoiceTotals(params.fetchedInvoice),
  })

  return { footerProps }
}
