import { useCallback, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { customerDetailQueryOptions } from '@/api/customers'
import { canOpenCustomer } from '@/features/actions/action-role-predicates'
import { createCustomerPageActions } from '@/features/actions/customer-vehicle-page-actions'
import { useAuthRole } from '@/features/actions/use-auth-role'
import { useCustomerDeleteHandler } from './use-customer-delete-handler'
import {
  createCustomerRowActions,
  getCustomerListRowLabel,
  type CustomerListRow,
} from '@/features/actions/customer-row-actions'
import { useRegistryRowBehaviour } from '@/features/actions/use-registry-row-behaviour'
import { useRegistryRowShortcuts } from '@/features/shortcuts/use-registry-row-shortcuts'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'

export function useCustomerListRowBehaviour(
  openPeek: (id: string) => void,
  records: CustomerListRow[],
) {
  const { t } = useTranslation('customers')
  const navigate = useNavigate()
  const role = useAuthRole()
  const queryClient = useQueryClient()
  const handleDelete = useCustomerDeleteHandler()

  const customerActionDefinitions = useMemo(() => {
    const { salesOrder, startService, grant, revoke } = createCustomerPageActions(t)
    return [...createCustomerRowActions(t), salesOrder, startService, grant, revoke]
  }, [t])

  const prefetchCustomerDetail = useCallback(
    (row: CustomerListRow) => {
      if (!canOpenCustomer(role)) return
      scheduleDetailPrefetch(queryClient, customerDetailQueryOptions(row.id))
    },
    [queryClient, role],
  )

  const tableRowBehaviour = useMemo(
    () => ({
      getRowHref: (row: CustomerListRow) =>
        canOpenCustomer(role) ? `/customers/${row.id}` : undefined,
      getRowAccessibleName: (row: CustomerListRow) =>
        t('list.rowAria', { name: getCustomerListRowLabel(row) }),
      onRowClick: (row: CustomerListRow) => {
        if (canOpenCustomer(role)) openPeek(row.id)
      },
      onRowPrefetch: prefetchCustomerDetail,
    }),
    [openPeek, prefetchCustomerDetail, role, t],
  )

  const runContext = useMemo(
    () => ({ navigate, onDelete: handleDelete, t }),
    [handleDelete, navigate, t],
  )

  useRegistryRowShortcuts({
    role,
    definitions: customerActionDefinitions,
    runContext,
    records,
  })

  return useRegistryRowBehaviour({
    role,
    definitions: customerActionDefinitions,
    runContext,
    tableBehaviour: tableRowBehaviour,
  })
}
