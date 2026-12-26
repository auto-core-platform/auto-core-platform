import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { billableOrdersKey, useBillableOrders } from '@/api/invoice-backlog'
import { useCreateInvoiceFromOrder } from '@/api/sales-orders'
import { useCreateInvoiceFromWorkshopOrder } from '@/api/workshop'
import { RecallBillingCancelled, withRecallBillingConfirmation } from '@/features/workshop/recall-billing'
import { useActionAccess } from '@/features/actions/use-action-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createInvoiceBacklogCreateAction,
  createInvoiceBacklogRetryAction,
  type InvoiceBacklogRecord,
} from '@/features/actions/invoice-backlog-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'

type BacklogRow = InvoiceBacklogRecord

function BacklogRowItem({ row }: { row: BacklogRow }) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const access = useActionAccess()
  const queryClient = useQueryClient()
  const createFromSales = useCreateInvoiceFromOrder()
  const createFromWorkshop = useCreateInvoiceFromWorkshopOrder(withRecallBillingConfirmation)
  const mutation = row.kind === 'sales' ? createFromSales : createFromWorkshop
  const detailPath = (row.kind === 'sales' ? APP_ROUTE_PATHS.salesOrderDetail : APP_ROUTE_PATHS.workshopOrderDetail).replace(
    ':id',
    row.id,
  )

  const action = createInvoiceBacklogCreateAction(t, row.kind)
  const create = () => {
    mutation.mutate(row.id, {
      onSuccess: (invoice: { id: string }) => {
        void queryClient.invalidateQueries({ queryKey: billableOrdersKey })
        navigate(
          row.kind === 'sales'
            ? APP_ROUTE_PATHS.salesInvoiceEdit.replace(':id', invoice.id)
            : APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', row.id),
        )
      },
      onError: (error) => {
        if (error instanceof RecallBillingCancelled) return
        toast.error(getErrorMessage(error, t('invoices.list.backlog.createFailed')))
      },
    })
  }

  return (
    <li
      className="flex flex-wrap items-center justify-between gap-2 py-2"
      data-testid={`invoice-backlog-row-${row.order_number}`}
    >
      <div className="min-w-0">
        <Link to={detailPath} className="font-medium underline-offset-4 hover:underline">
          {row.order_number}
        </Link>
        <p className="truncate text-sm text-muted-foreground">
          {row.kind === 'sales' ? t('invoices.list.backlog.salesOrder') : t('invoices.list.backlog.workshopOrder')}
          {row.customer_name ? ` · ${row.customer_name}` : ''}
        </p>
      </div>
      <RegistryActionButton
        action={action}
        record={row}
        runContext={{ onCreate: create }}
        access={access}
        label={mutation.isPending ? t('invoices.list.backlog.creating') : undefined}
        loading={mutation.isPending}
        showIcon={false}
        className="min-h-11 max-sm:w-full"
      />
    </li>
  )
}

/** "Abzurechnen (n)": completed orders without an invoice, each with a direct "Rechnung erstellen" (AUT-1594). */
export function InvoiceBacklogPanel({ showRows }: { showRows: boolean }) {
  const { t } = useTranslation('sales')
  const access = useActionAccess()
  const { data, isError, refetch } = useBillableOrders()
  const retryAction = createInvoiceBacklogRetryAction(t)

  if (isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive" data-testid="invoice-backlog-error">
        <span>{t('invoices.list.backlog.loadFailed')}</span>
        <RegistryActionButton
          action={retryAction}
          record={undefined}
          runContext={{ onRetry: () => void refetch() }}
          access={access}
          showIcon={false}
          className="min-h-11"
        />
      </div>
    )
  }
  if (!showRows || !data || !Array.isArray(data.sales_orders) || !Array.isArray(data.workshop_orders) || !data.total) return null

  const rows: BacklogRow[] = [
    ...data.sales_orders.map((order) => ({ ...order, kind: 'sales' as const })),
    ...data.workshop_orders.map((order) => ({ ...order, kind: 'workshop' as const })),
  ]
  const hidden = data.total - rows.length

  return (
    <section
      aria-label={t('invoices.list.backlog.regionLabel')}
      className="rounded-lg border bg-card p-4"
      data-testid="invoice-backlog"
    >
      <h2 className="sr-only" data-testid="invoice-backlog-title">
        {t('invoices.list.backlog.title', { count: data.total })}
      </h2>
      <ul className="mt-2 max-h-72 divide-y overflow-auto">
        {rows.map((row) => (
          <BacklogRowItem key={`${row.kind}-${row.id}`} row={row} />
        ))}
      </ul>
      {hidden > 0 && (
        <p className="mt-2 text-sm text-muted-foreground">{t('invoices.list.backlog.more', { count: hidden })}</p>
      )}
    </section>
  )
}
