import type { Access } from '@/access/access'
import { useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { WorkshopOrder } from '@/api/types'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import { customerBlockOf } from '@/components/customers/CustomerBlockOverrideControl'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderDetailActions,
  type WorkOrderDetailActionContext,
  type WorkOrderDetailRecord,
} from '@/features/actions/work-order-detail-actions'
import type { WorkOrderDetailActionBinding } from '../components/WorkOrderDetailActionButton'
import type { useWorkshopCheckout } from './useWorkshopCheckout'

type CheckoutState = Pick<
  ReturnType<typeof useWorkshopCheckout>,
  | 'tasks'
  | 'fetchedInvoice'
  | 'isInvoicePending'
  | 'activeInvoiceId'
  | 'isCheckoutOpen'
  | 'setIsCheckoutOpen'
  | 'handleCreateDraftInCheckout'
  | 'handleIssueInvoiceInCheckout'
  | 'handleReopenTask'
>

type UseWorkOrderDetailActionBindingOptions = {
  order: WorkshopOrder
  access: Access
  checkout: CheckoutState
  openFitmentSearch: (taskId: string) => void
  requestDeleteTask: (taskId: string) => void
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
  requestDeleteTask,
}: UseWorkOrderDetailActionBindingOptions) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const newTaskInputRef = useRef<HTMLInputElement>(null)
  const definitions = useMemo(() => createWorkOrderDetailActions(t), [t])
  const record: WorkOrderDetailRecord = {
    id: order.id,
    status: order.status,
    invoice: order.invoice,
    tasks: checkout.tasks,
    invoiceStatus: checkout.fetchedInvoice?.status ?? null,
    checkoutInvoiceId: checkout.activeInvoiceId,
    isCheckoutOpen: checkout.isCheckoutOpen,
  }

  const { setIsCheckoutOpen, handleCreateDraftInCheckout, handleIssueInvoiceInCheckout, handleReopenTask } =
    checkout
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
          if (!isCustomerBlocked(customerBlockOf(order.customer).blockLevel)) {
            void handleIssueInvoiceInCheckout()
          }
        },
        reopenTask: handleReopenTask,
        addTask: () => newTaskInputRef.current?.focus(),
        openFitmentSearch,
        requestDeleteTask,
      },
    }),
    [
      handleCreateDraftInCheckout,
      handleIssueInvoiceInCheckout,
      handleReopenTask,
      navigate,
      order.customer,
      openFitmentSearch,
      requestDeleteTask,
      setIsCheckoutOpen,
    ],
  )
  // Keep the issue link in the URL until the invoice query settles. Other actions can run immediately.
  const linkDefinitions = checkout.activeInvoiceId && checkout.isInvoicePending
    ? definitions.filter((action) => action.id !== ENTITY_ACTION_IDS.workOrderIssueInvoice)
    : definitions
  useRegistryActionParam(linkDefinitions, record, linkRunContext, access)

  const actionBinding: WorkOrderDetailActionBinding = { definitions, record, access }
  return { actionBinding, newTaskInputRef }
}
