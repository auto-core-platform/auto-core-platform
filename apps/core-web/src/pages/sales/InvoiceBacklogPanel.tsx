import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useBillableOrders, type BillableOrder } from '@/api/invoice-backlog'
import { useCreateInvoiceFromOrder } from '@/api/sales-orders'
import { useCreateInvoiceFromWorkshopOrder } from '@/api/workshop'
import { can } from '@/access/access'
import { useActionAccess } from '@/features/actions/use-action-access'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'

type BacklogKind = 'sales' | 'workshop'

type BacklogRow = BillableOrder & { kind: BacklogKind }

function BacklogRowItem({ row, canCreate }: { row: BacklogRow; canCreate: boolean }) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const createFromSales = useCreateInvoiceFromOrder()
  const createFromWorkshop = useCreateInvoiceFromWorkshopOrder()
  const mutation = row.kind === 'sales' ? createFromSales : createFromWorkshop
  const detailPath = (row.kind === 'sales' ? APP_ROUTE_PATHS.salesOrderDetail : APP_ROUTE_PATHS.workshopOrderDetail).replace(
    ':id',
    row.id,
  )

  const create = () => {
    mutation.mutate(row.id, {
      onSuccess: (invoice: { id: string }) => {
        navigate(APP_ROUTE_PATHS.salesInvoiceEdit.replace(':id', invoice.id))
      },
      onError: (error) => {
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
      {canCreate && (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 max-sm:w-full"
          disabled={mutation.isPending}
          onClick={create}
        >
          {mutation.isPending ? t('invoices.list.backlog.creating') : t('invoices.list.backlog.createInvoice')}
        </Button>
      )}
    </li>
  )
}

/** "Abzurechnen (n)": completed orders without an invoice, each with a direct "Rechnung erstellen" (AUT-1594). */
export function InvoiceBacklogPanel() {
  const { t } = useTranslation('sales')
  const access = useActionAccess()
  const { data, isError, refetch } = useBillableOrders()

  if (isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive" data-testid="invoice-backlog-error">
        <span>{t('invoices.list.backlog.loadFailed')}</span>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => void refetch()}>
          {t('invoices.list.backlog.retry')}
        </Button>
      </div>
    )
  }
  if (!data || data.total === 0) return null

  const rows: BacklogRow[] = [
    ...data.sales_orders.map((order) => ({ ...order, kind: 'sales' as const })),
    ...data.workshop_orders.map((order) => ({ ...order, kind: 'workshop' as const })),
  ]
  const hidden = data.total - rows.length
  const canCreate = can(access, 'sales.order.invoice') && can(access, 'workshop.order.invoice')

  return (
    <section
      aria-label={t('invoices.list.backlog.regionLabel')}
      className="rounded-lg border bg-card p-4"
      data-testid="invoice-backlog"
    >
      <h2 className="text-base font-semibold" data-testid="invoice-backlog-title">
        {t('invoices.list.backlog.title', { count: data.total })}
      </h2>
      <ul className="mt-2 max-h-72 divide-y overflow-auto">
        {rows.map((row) => (
          <BacklogRowItem key={`${row.kind}-${row.id}`} row={row} canCreate={canCreate} />
        ))}
      </ul>
      {hidden > 0 && (
        <p className="mt-2 text-sm text-muted-foreground">{t('invoices.list.backlog.more', { count: hidden })}</p>
      )}
    </section>
  )
}
