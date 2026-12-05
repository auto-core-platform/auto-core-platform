import { useCallback, useMemo } from 'react'
import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import type { QueryClient } from '@tanstack/react-query'

import {
  useGenerateWorkshopPdf,
  workshopOrderDetailQueryOptions,
} from '@/api/workshop'
import { canOpenWorkshopOrder } from '@/features/actions/action-role-predicates'
import { useActionAccess } from '@/features/actions/use-action-access'
import {
  createWorkshopOrderRowActions,
  type WorkshopOrderListRow,
} from '@/features/actions/work-order-row-actions'
import { useRegistryRowBehaviour } from '@/features/actions/use-registry-row-behaviour'
import { useRegistryRowShortcuts } from '@/features/shortcuts/use-registry-row-shortcuts'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'

export function useWorkshopOrderListRowBehaviour(
  t: TFunction<'workshop'>,
  navigate: NavigateFunction,
  queryClient: QueryClient,
  openPeek: (id: string) => void,
  records: WorkshopOrderListRow[],
) {
  const access = useActionAccess()
  const generatePdf = useGenerateWorkshopPdf()

  const prefetchOrderDetail = useCallback(
    (row: WorkshopOrderListRow) => {
      if (!canOpenWorkshopOrder(access)) return
      scheduleDetailPrefetch(queryClient, workshopOrderDetailQueryOptions(row.id))
    },
    [queryClient, access],
  )

  const workOrderActionDefinitions = useMemo(() => createWorkshopOrderRowActions(t), [t])

  const tableRowBehaviour = useMemo(
    () => ({
      getRowHref: (row: WorkshopOrderListRow) =>
        canOpenWorkshopOrder(access) ? `/workshop/orders/${row.id}` : undefined,
      getRowAccessibleName: (row: WorkshopOrderListRow) =>
        t('orders.list.rowAria', { orderNo: row.orderNo }),
      onRowClick: (row: WorkshopOrderListRow) => {
        if (canOpenWorkshopOrder(access)) openPeek(row.id)
      },
      onRowPrefetch: prefetchOrderDetail,
    }),
    [openPeek, prefetchOrderDetail, access, t],
  )

  const runContext = useMemo(
    () => ({ navigate, generatePdf, t }),
    [generatePdf, navigate, t],
  )

  useRegistryRowShortcuts({
    access,
    definitions: workOrderActionDefinitions,
    runContext,
    records,
  })

  return useRegistryRowBehaviour({
    access,
    definitions: workOrderActionDefinitions,
    runContext,
    tableBehaviour: tableRowBehaviour,
  })
}
