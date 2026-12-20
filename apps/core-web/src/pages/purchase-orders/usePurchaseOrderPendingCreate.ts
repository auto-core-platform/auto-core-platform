import { useCallback, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useCreatePO } from '@/api/purchase-orders'
import type { PurchaseOrder } from '@/api/types'
import { getApiErrorBody, getErrorMessage } from '@/api/api-error'
import { describePendingCreateError, useListPendingCreate } from '@/features/interaction/use-list-pending-create'

export type PurchaseOrderCreateRequest = {
  vendorId: string
  vendorName: string
}

/** Router state of the vendor step opened by "Bearbeiten": the refusal of the failed create. */
export type PurchaseOrderCreateErrorState = { createError: string }

let queuedCreate: PurchaseOrderCreateRequest | null = null

/** Hands the wizard's create to the list. One slot: a second handoff replaces a create the list has not taken. */
export function queuePurchaseOrderCreate(request: PurchaseOrderCreateRequest) {
  queuedCreate = request
}

export function takeQueuedPurchaseOrderCreate() {
  const request = queuedCreate
  queuedCreate = null
  return request
}

function buildPendingOrder(localId: string, payload: PurchaseOrderCreateRequest): PurchaseOrder {
  return {
    id: localId,
    vendor_id: payload.vendorId,
    vendor: {
      id: payload.vendorId,
      name: payload.vendorName,
      email: '',
      account_number: '',
      is_active: true,
      createdAt: '',
      updatedAt: '',
    },
    status: 'DRAFT',
    order_number: '',
    expected_delivery_date: null,
    sent_at: null,
    items: [],
    createdAt: '',
  }
}

/** Purchase-order create stays server-confirmed behind a pending list row (ADR-0036 R1). */
export function usePurchaseOrderPendingCreate(serverRows: PurchaseOrder[], dataUpdatedAt: number) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const createOrder = useCreatePO()
  // The server answered: its reason (coded, DE/EN) is shown, the generic text only when it sent none.
  const describeError = (error: unknown) => {
    const failed = t('purchaseOrders.create.createFailed')
    if (typeof getApiErrorBody(error)?.code === 'string') return getErrorMessage(error, failed)
    return describePendingCreateError(error, { unconfirmed: t('purchaseOrders.create.createUnconfirmed'), failed })
  }
  const pending = useListPendingCreate<PurchaseOrderCreateRequest, PurchaseOrder>({
    create: (payload) => createOrder.mutateAsync({ vendorId: payload.vendorId, items: [] }),
    buildRow: buildPendingOrder,
    serverRows,
    dataUpdatedAt,
    describeError,
    onCreated: (created) => {
      toast.success(t('purchaseOrders.create.created'))
      // Lands on the detail with focus in the quick-add part search.
      navigate(
        buildActionDialogHref(
          APP_ROUTE_PATHS.purchaseOrderDetail.replace(':id', created.id),
          ENTITY_ACTION_IDS.purchaseOrderQuickAdd,
        ),
      )
    },
  })

  const { submit } = pending
  useEffect(() => {
    const request = takeQueuedPurchaseOrderCreate()
    if (request) submit(request)
  }, [submit])

  /** "Bearbeiten": back to the vendor step with the refused vendor picked and the refusal shown there. */
  const { reopen } = pending
  const edit = useCallback(
    (localId: string) => {
      const reopened = reopen(localId)
      if (!reopened) return
      const state: PurchaseOrderCreateErrorState = { createError: reopened.message }
      navigate(`${APP_ROUTE_PATHS.purchaseOrderNew}?vendorId=${encodeURIComponent(reopened.payload.vendorId)}`, { state })
    },
    [navigate, reopen],
  )

  return { ...pending, edit }
}
