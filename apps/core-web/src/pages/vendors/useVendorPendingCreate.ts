import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { canCreatePurchaseOrder } from '@/features/actions/action-role-predicates'
import { useCreateVendor } from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { getErrorMessage } from '@/lib/error-utils'
import { parseAccountNumberTaken } from './vendor-duplicate'
import { describePendingCreateError, useListPendingCreate } from '@/features/interaction/use-list-pending-create'

export type VendorCreateRequest = {
  name: string
  email: string | null
  account_number: string | null
  brandIds: number[]
}

/** Long enough to reach the next step after creating (AUT-1851). */
const CREATED_TOAST_MS = 10000

/** The entered name and email (if any) only. The account number and brands wait for the server. */
function buildPendingVendor(localId: string, payload: VendorCreateRequest): Vendor {
  return {
    id: localId,
    name: payload.name,
    email: payload.email,
    account_number: null,
    is_active: true,
    supportedBrands: [],
    createdAt: '',
    updatedAt: '',
  }
}

/** Vendor create stays server-confirmed behind a pending list row (ADR-0036 R1). */
export function useVendorPendingCreate(serverRows: Vendor[], dataUpdatedAt: number) {
  const { t } = useTranslation('finance')
  const createVendor = useCreateVendor()
  const navigate = useNavigate()
  const access = useAccess()
  return useListPendingCreate<VendorCreateRequest, Vendor>({
    create: createVendor.mutateAsync,
    buildRow: buildPendingVendor,
    serverRows,
    dataUpdatedAt,
    describeError: (error) =>
      parseAccountNumberTaken(error)
        ? getErrorMessage(error, t('vendors.dialog.createFailed'))
        : describePendingCreateError(error, {
            unconfirmed: t('vendors.dialog.createUnconfirmed'),
            failed: t('vendors.dialog.createFailed'),
          }),
    onCreated: (created) =>
      toast.success(t('vendors.dialog.created'), {
        duration: CREATED_TOAST_MS,
        action: { label: t('vendors.dialog.openCreated'), onClick: () => navigate(`/vendors/${created.id}`) },
        cancel: canCreatePurchaseOrder(access)
          ? {
              label: t('vendors.dialog.orderForCreated'),
              onClick: () => navigate(`/purchase-orders/new?vendorId=${created.id}`),
            }
          : undefined,
      }),
  })
}
