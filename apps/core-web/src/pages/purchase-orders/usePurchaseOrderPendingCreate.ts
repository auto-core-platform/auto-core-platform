import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useCreatePO } from '@/api/purchase-orders'
import type { PurchaseOrder } from '@/api/types'
import { describePendingCreateError, useListPendingCreate } from '@/features/interaction/use-list-pending-create'

export type PurchaseOrderCreateRequest = {
  vendorId: string
  vendorName: string
}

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
  const pending = useListPendingCreate<PurchaseOrderCreateRequest, PurchaseOrder>({
    create: (payload) => createOrder.mutateAsync({ vendorId: payload.vendorId, items: [] }),
    buildRow: buildPendingOrder,
    serverRows,
    dataUpdatedAt,
    describeError: (error) =>
      describePendingCreateError(error, {
        unconfirmed: t('purchaseOrders.create.createUnconfirmed'),
        failed: t('purchaseOrders.create.createFailed'),
      }),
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

  return pending
}
