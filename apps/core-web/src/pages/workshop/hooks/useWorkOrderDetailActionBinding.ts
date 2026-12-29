import type { Access } from '@/access/access'
import { useMemo, useRef } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { WorkshopOrder } from '@/api/types'
import { useAddNoticeTask, useVehicleNotices } from '@/api/vehicle-notices'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { isIntakeUndoOffered } from '@/features/workshop/intake-undo'
import { invoiceBlockOf } from '../order-block'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'
import { selectNoticeTargets } from '@/pages/vehicles/vehicle-notice-model'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderDetailActions,
  type WorkOrderDetailActionContext,
  type WorkOrderDetailRecord,
} from '@/features/actions/work-order-detail-actions'
import type { WorkOrderDetailActionBinding } from '../components/WorkOrderDetailActionButton'
import { useOrderBillingSteps } from './useOrderBillingSteps'
import type { useWorkshopCheckout } from './useWorkshopCheckout'

/** Actions whose gate needs the loaded invoice status. */
const INVOICE_QUERY_ACTION_IDS = new Set<string>([
  ENTITY_ACTION_IDS.workOrderIssueInvoice,
  ENTITY_ACTION_IDS.workOrderPreviewDraftInvoice,
])

type CheckoutState = Pick<
  ReturnType<typeof useWorkshopCheckout>,
  | 'tasks'
  | 'fetchedInvoice'
  | 'isInvoicePending'
  | 'activeInvoiceId'
  | 'isCheckoutOpen'
  | 'setIsCheckoutOpen'
  | 'handleCreateDraftInCheckout'
  | 'requestIssueInvoice'
  | 'handleRegenerateDraft'
  | 'handleDiscardDraft'
  | 'draftMaintenancePending'
  | 'handlePreviewDraft'
  | 'draftPreviewPending'
  | 'handleReopenTask'
>

type UseWorkOrderDetailActionBindingOptions = {
  order: WorkshopOrder
  access: Access
  checkout: CheckoutState
  openFitmentSearch: (taskId: string) => void
  openPackagePicker: (taskId: string) => void
  openDeductionDialog: (taskId: string) => void
  requestDeleteTask: (taskId: string) => void
  requestCancel: () => void
  requestIntakeUndo: () => void
  requestReopenCancelled: () => void
  requestAbort: () => void
  finishOrder: () => void
}

/**
 * The registry actions of the work order page (checkout, invoice, tasks) with the record and access the page
 * buttons are gated on. It also runs `?action=<id>` from Cmd+K with the same gate: the checkout opens (it
 * does not toggle) and add-task focuses the new-task field so the title can be typed.
 */
export function useWorkOrderDetailActionBinding({
  order,
  access,
  checkout,
  openFitmentSearch,
  openPackagePicker,
  openDeductionDialog,
  requestDeleteTask,
  requestCancel,
  requestIntakeUndo,
  requestReopenCancelled,
  requestAbort,
  finishOrder,
}: UseWorkOrderDetailActionBindingOptions) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const newTaskInputRef = useRef<HTMLInputElement>(null)
  const { supplementary, internalClose } = useOrderBillingSteps(order.id)
  const requestSupplementaryBilling = supplementary.request
  const requestCloseWithoutInvoice = internalClose.request
  const definitions = useMemo(() => createWorkOrderDetailActions(t), [t])
  const noticesQuery = useVehicleNotices(order.vehicle.id, 'OPEN')
  const addNoticeTask = useAddNoticeTask(order.vehicle.id, order.id)
  const noticeTargets = useMemo(() => selectNoticeTargets(noticesQuery.data?.data ?? []), [noticesQuery.data])
  const { mutateAsync: addNoticeTaskAsync } = addNoticeTask
  const runAddNoticeTask = useMemo(
    () => async (noticeId: string) => {
      try {
        await addNoticeTaskAsync(noticeId)
        toast.success(t('vehicleNotices.taskAddedToast'))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('vehicleNotices.taskFailed')))
      }
    },
    [addNoticeTaskAsync, t],
  )
  const record: WorkOrderDetailRecord = {
    noticeTargets,
    id: order.id,
    status: order.status,
    purpose: order.purpose,
    intakeUndoOffered: isIntakeUndoOffered(order),
    cancelReopenOffered: order.cancelReopenOffered,
    approvalLimit: order.approvalLimitCheck,
    invoice: order.invoice,
    tasks: checkout.tasks,
    invoiceStatus: checkout.fetchedInvoice?.status ?? null,
    checkoutInvoiceId: checkout.activeInvoiceId,
    isCheckoutOpen: checkout.isCheckoutOpen,
  }

  const {
    setIsCheckoutOpen,
    handleCreateDraftInCheckout,
    requestIssueInvoice,
    handleRegenerateDraft,
    handleDiscardDraft,
    handlePreviewDraft,
    handleReopenTask,
  } = checkout
  const linkRunContext = useMemo<WorkOrderDetailActionContext>(
    () => ({
      navigate,
      page: {
        toggleCheckout: () => setIsCheckoutOpen(true),
        createDraftInvoice: () => {
          setIsCheckoutOpen(true)
          void handleCreateDraftInCheckout()
        },
        issueInvoice: () => {
          setIsCheckoutOpen(true)
          const { blockLevel, blockReason } = invoiceBlockOf(order)
          if (isCustomerBlocked(blockLevel)) {
            toast.error(
              blockReason
                ? t('checkout.toast.issueBlockedByCustomer', { reason: blockReason })
                : t('checkout.toast.issueUnavailable'),
            )
            return
          }
          void requestIssueInvoice()
        },
        regenerateDraftInvoice: () => {
          setIsCheckoutOpen(true)
          void handleRegenerateDraft()
        },
        discardDraftInvoice: () => {
          setIsCheckoutOpen(true)
          void handleDiscardDraft()
        },
        previewDraftInvoice: () => {
          setIsCheckoutOpen(true)
          void handlePreviewDraft()
        },
        reopenTask: handleReopenTask,
        requestCancel,
        requestIntakeUndo,
        requestReopenCancelled,
        requestAbort,
        finishOrder,
        requestSupplementaryBilling,
        requestCloseWithoutInvoice,
        addTask: () => newTaskInputRef.current?.focus(),
        openFitmentSearch,
        openPackagePicker,
        openDeductionDialog,
        requestDeleteTask,
        addNoticeTask: (noticeId) => void runAddNoticeTask(noticeId),
      },
    }),
    [
      t,
      handleCreateDraftInCheckout,
      requestIssueInvoice,
      handleRegenerateDraft,
      handleDiscardDraft,
      handlePreviewDraft,
      handleReopenTask,
      navigate,
      order,
      openFitmentSearch,
      openPackagePicker,
      openDeductionDialog,
      requestDeleteTask,
      requestCancel,
      requestIntakeUndo,
      requestReopenCancelled,
      requestAbort,
      finishOrder,
      requestSupplementaryBilling,
      requestCloseWithoutInvoice,
      runAddNoticeTask,
      setIsCheckoutOpen,
    ],
  )
  // Keep the issue and preview links in the URL until the invoice query settles. Other actions can run immediately.
  const linkDefinitions = checkout.activeInvoiceId && checkout.isInvoicePending
    ? definitions.filter((action) => !INVOICE_QUERY_ACTION_IDS.has(action.id))
    : definitions
  useRegistryActionParam(linkDefinitions, record, linkRunContext, access)

  const draft = useMemo(
    () => ({
      page: {
        previewDraftInvoice: () => void handlePreviewDraft(),
        regenerateDraftInvoice: () => void handleRegenerateDraft(),
        discardDraftInvoice: () => void handleDiscardDraft(),
      },
      pending: checkout.draftMaintenancePending,
      previewPending: checkout.draftPreviewPending,
    }),
    [handlePreviewDraft, handleRegenerateDraft, handleDiscardDraft, checkout.draftMaintenancePending, checkout.draftPreviewPending],
  )
  const actionBinding: WorkOrderDetailActionBinding = { definitions, record, access, draft }
  return { actionBinding, newTaskInputRef, supplementary, internalClose }
}
