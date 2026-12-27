import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useSalesOrders } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { FileText, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { Access } from '@/access/access'
import { canCreateInvoiceDraft } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatDate } from '@/lib/format'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import type { ReopenedCreate } from '@/features/interaction/use-list-pending-create'
import { FreeInvoiceDialog, useFreeInvoiceDialog } from './FreeInvoiceDialog'
import { useInvoiceOrderPicker } from './useInvoiceOrderPicker'
import { invoiceOrderCustomerName, type InvoiceDraftCreateRequest } from './useInvoicePendingCreate'

const PICKER_PAGE_SIZE = 20
const SEARCH_DEBOUNCE_MS = 250

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Order without an invoice: the list creates the draft. */
  onCreate: (order: SalesOrder) => void
  /** Order with an invoice draft: the list opens it. */
  onOpenDraft: (order: SalesOrder) => void
  /** AUT-3333: an invoice without an order. */
  onFreeInvoice: () => void
  /** The refusal of the create taken back with "Bearbeiten", and the customer it was for (the search start). */
  refusal?: { message: string; search: string } | null
}

/** Search text with its debounce; a refused create starts it on that customer. */
function usePickerSearch(startWith: string | undefined) {
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    if (startWith === undefined) return
    setSearch(startWith)
    setDebounced(startWith.trim())
  }, [startWith])
  useEffect(() => {
    const handle = window.setTimeout(() => setDebounced(search.trim()), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(handle)
  }, [search])
  return { search, setSearch, debounced }
}

function PickerRefusal({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="text-sm text-destructive" data-testid="invoice-picker-refused">
      {message}
    </p>
  )
}

/** Completed sales orders waiting for an invoice. A pick creates (or reopens) the draft. */
function InvoiceOrderPickerDialog({ open, onOpenChange, onCreate, onOpenDraft, onFreeInvoice, refusal }: Props) {
  const { t } = useTranslation('sales')
  const { search, setSearch, debounced } = usePickerSearch(refusal?.search)

  const query = useSalesOrders(
    {
      page: 1,
      pageSize: PICKER_PAGE_SIZE,
      search: debounced || undefined,
      sortField: 'createdAt',
      sortDirection: 'desc',
      filters: [{ field: 'status', value: 'COMPLETED' }],
    },
    { enabled: open, fresh: true },
  )
  const orders = query.data?.data ?? []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('invoices.picker.title')}</DialogTitle>
        </DialogHeader>
        <PickerRefusal message={refusal?.message} />
        <Button
          type="button"
          data-action-id={ENTITY_ACTION_IDS.invoiceCreateFree}
          className="min-h-11"
          onClick={() => {
            onOpenChange(false)
            onFreeInvoice()
          }}
        >
          <Plus className="mr-2 h-4 w-4" /> {t('invoices.free.title')}
        </Button>
        <Input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('invoices.picker.searchPlaceholder')}
          aria-label={t('invoices.picker.searchPlaceholder')}
          className="h-11"
        />
        {query.isError ? (
          <p role="alert" className="text-sm text-destructive" data-testid="invoice-picker-error">
            {t('invoices.picker.loadFailed')}
          </p>
        ) : query.isLoading ? (
          <p role="status" className="text-sm text-muted-foreground">{t('invoices.picker.loading')}</p>
        ) : orders.length === 0 ? (
          <div className="space-y-3" data-testid="invoice-picker-empty">
            <p className="text-sm text-muted-foreground">{t('invoices.picker.empty')}</p>
            <Button variant="outline" asChild className="min-h-11">
              <Link to={APP_ROUTE_PATHS.salesOrders}>{t('invoices.picker.openOrders')}</Link>
            </Button>
          </div>
        ) : (
          <ul className="space-y-2" aria-label={t('invoices.picker.title')}>
            {orders.map((order) => (
              <li key={order.id}>
                <Button
                  type="button"
                  variant="outline"
                  data-action-id={ENTITY_ACTION_IDS.salesOrderCreateInvoice}
                  className="h-auto min-h-11 w-full justify-between gap-3 py-2 text-left"
                  onClick={() => (order.invoice ? onOpenDraft(order) : onCreate(order))}
                >
                  <span className="min-w-0">
                    <span className="block font-medium">{order.order_number}</span>
                    <span className="block truncate text-sm font-normal text-muted-foreground">
                      {[invoiceOrderCustomerName(order), order.vehicle?.plate, formatDate(order.createdAt)]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-sm">
                    <FileText className="h-4 w-4" />
                    {order.invoice ? t('invoices.picker.openDraft') : t('invoices.picker.create')}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="space-y-2">
          <Button variant="outline" asChild className="min-h-11">
            <Link to={APP_ROUTE_PATHS.workshopOrders} onClick={() => onOpenChange(false)}>
              {t('invoices.picker.workshopLink')}
            </Link>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

type NewInvoiceProps = {
  submit: (request: InvoiceDraftCreateRequest) => void
  draft?: ReopenedCreate<InvoiceDraftCreateRequest> | null
  onDraftConsumed?: () => void
}

/** The "+ Rechnung" button with its order picker. */
export function NewInvoiceButton({ submit, draft, onDraftConsumed }: NewInvoiceProps) {
  const { t } = useTranslation('sales')
  const picker = useInvoiceOrderPicker(submit, draft, onDraftConsumed)
  const free = useFreeInvoiceDialog()
  return (
    <>
      <Button data-action-id={ENTITY_ACTION_IDS.invoiceCreateFromOrder} onClick={picker.openPicker}>
        <Plus className="mr-2 h-4 w-4" /> {t('invoices.list.newInvoice')}
      </Button>
      <InvoiceOrderPickerDialog {...picker.dialogProps} onFreeInvoice={free.openDialog} />
      <FreeInvoiceDialog {...free.dialogProps} />
    </>
  )
}

/** The "+ Rechnung" entry, offered only with `invoice.draft.create` (AUT-2380). */
export function NewInvoiceEntry({ access, ...rest }: NewInvoiceProps & { access: Access }) {
  return canCreateInvoiceDraft(access) ? <NewInvoiceButton {...rest} /> : null
}
