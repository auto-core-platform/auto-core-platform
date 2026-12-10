import { useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { SalesOrder } from '@/api/types'
import { useRegistryRowShortcuts } from '@/features/shortcuts/use-registry-row-shortcuts'
import { salesOrderDetailQueryOptions } from '@/api/sales-orders'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { useActionAccess } from '@/features/actions/use-action-access'
import {
  createSalesOrderRowActions,
  type SalesOrderRowActionRecord,
} from '@/features/actions/sales-order-row-actions'
import { useRegistryRowBehaviour } from '@/features/actions/use-registry-row-behaviour'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'
import { useSalesOrderDeleteHandler } from './use-sales-order-delete-handler'

export function useSalesOrderListRowBehaviour(records: SalesOrder[]) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const access = useActionAccess()
  const handleDelete = useSalesOrderDeleteHandler()
  const onAdvanceStatus = useSalesOrderAdvanceStatusHandler()

  const definitions = useMemo(() => createSalesOrderRowActions(t), [t])

  const tableRowBehaviour = useMemo(
    () => ({
      onRowClick: (row: SalesOrderRowActionRecord) => navigate(`/sales-orders/${row.id}`),
      onRowPrefetch: (row: SalesOrderRowActionRecord) => {
        if (!canOpenBackOfficeDetail(access)) return
        scheduleDetailPrefetch(queryClient, salesOrderDetailQueryOptions(row.id))
      },
    }),
    [navigate, queryClient, access],
  )

  const runContext = useMemo(
    () => ({ navigate, onDelete: handleDelete, onAdvanceStatus, t }),
    [handleDelete, navigate, onAdvanceStatus, t],
  )

  useRegistryRowShortcuts({ access, definitions, runContext, records })

  return useRegistryRowBehaviour({
    access,
    definitions,
    runContext,
    tableBehaviour: tableRowBehaviour,
  })
}
