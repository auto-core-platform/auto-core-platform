import { useEffect, useMemo, useState } from 'react'
import type { QueryKey } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import type { DataTableBulkControls } from '@/components/data-table/data-table-props'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import {
  canChangeServiceAdvisor,
  createBulkServiceAdvisorAction,
  MAX_BULK_SERVICE_ADVISOR_ORDERS,
  type ServiceAdvisorOrder,
} from '@/features/actions/service-advisor-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import type { WorkshopOrderListRow } from '@/features/actions/work-order-row-actions'
import { useInfiniteListRefresh } from '@/hooks/useInfiniteListRefresh'
import { BulkServiceAdvisorDialog } from './BulkServiceAdvisorDialog'

/** AUT-4906: the handover as a button of the selection bar and, with the same definition, in Cmd+K. */
function WorkshopOrderBulkActions({ orders, openHandover }: { orders: WorkshopOrderListRow[]; openHandover: (orders: ServiceAdvisorOrder[]) => void }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const actions = useMemo(() => [createBulkServiceAdvisorAction(t)], [t])
  const runContext = useMemo(
    () => ({
      // A copy of what the user sees now: the server compares the advisor of each order with it.
      openDialog: () => openHandover(orders.map(({ id, orderNo, serviceAdvisorId }) => ({ id, orderNo, serviceAdvisorId }))),
    }),
    [openHandover, orders],
  )

  useEffect(() => {
    const entries = mapRegistryActionsToPalette(actions, access, orders, runContext, () =>
      t('serviceAdvisor.bulk.selected', { count: orders.length }),
    )
    publishSelectionPaletteSection(entries.length > 0 ? { heading: t('serviceAdvisor.bulk.heading'), items: entries } : null)
    return () => publishSelectionPaletteSection(null)
  }, [actions, access, orders, runContext, t])

  return (
    <>
      {orders.length > MAX_BULK_SERVICE_ADVISOR_ORDERS ? (
        <span className="px-2 text-sm text-muted-foreground">{t('serviceAdvisor.bulk.limit', { max: MAX_BULK_SERVICE_ADVISOR_ORDERS })}</span>
      ) : null}
      {actions.map((action) => (
        <RegistryActionButton
          key={action.id}
          action={action}
          record={orders}
          runContext={runContext}
          access={access}
          variant="outline"
          size="sm"
          className="min-h-11 md:min-h-8"
        />
      ))}
    </>
  )
}

/**
 * The selection of the order list and its dialog. The dialog belongs to the page, not to the selection bar: after a
 * partly refused handover the refreshed list may no longer hold the selected rows, and the reasons must stay readable.
 * Without the right to change the service advisor there is nothing to select for.
 */
export function useWorkshopOrderBulkActions(infiniteKey: QueryKey | undefined) {
  const canChange = canChangeServiceAdvisor(useActionAccess())
  const { refresh } = useInfiniteListRefresh(infiniteKey)
  const [handover, setHandover] = useState<{ orders: ServiceAdvisorOrder[]; controls: DataTableBulkControls } | null>(null)
  if (!canChange) return { bulkActions: undefined, dialog: null }
  return {
    bulkActions: (orders: WorkshopOrderListRow[], controls: DataTableBulkControls) => (
      <WorkshopOrderBulkActions orders={orders} openHandover={(selected) => setHandover({ orders: selected, controls })} />
    ),
    dialog: handover ? (
      <BulkServiceAdvisorDialog
        orders={handover.orders}
        onClose={() => setHandover(null)}
        onSaved={(failedIds) => {
          if (failedIds.length > 0) handover.controls.selectOnly(failedIds)
          else handover.controls.clearSelection()
          // The infinite list never refetches by itself (ADR-0035); after a failure it stays marked as outdated.
          void refresh().catch(() => undefined)
        }}
      />
    ) : null,
  }
}
