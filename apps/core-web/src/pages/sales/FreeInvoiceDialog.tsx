import { useCallback, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useCustomer, useCustomers } from '@/api/customers'
import { useCreateFreeInvoice } from '@/api/invoices'
import type { Customer } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCustomerName } from '@/lib/format-customer-name'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'

const CUSTOMER_PARAM = 'customerId'
const CUSTOMER_PAGE_SIZE = 8

/**
 * Open state of the free invoice dialog. The customer file and Cmd+K link to
 * `?action=invoice.createFree&customerId=…`, which opens it with that customer.
 */
export function useFreeInvoiceDialog() {
  const [searchParams] = useSearchParams()
  const linkedCustomerId = searchParams.get(CUSTOMER_PARAM) ?? ''
  const [state, setState] = useState<{ open: boolean; customerId: string }>({ open: false, customerId: '' })
  const openDialog = useCallback(() => setState({ open: true, customerId: '' }), [])
  const onOpenChange = useCallback((open: boolean) => setState((current) => ({ ...current, open })), [])
  useActionParamDispatch(
    useCallback(
      (actionId: string) => {
        if (actionId !== ENTITY_ACTION_IDS.invoiceCreateFree) return false
        setState({ open: true, customerId: linkedCustomerId })
        return (params: URLSearchParams) => params.delete(CUSTOMER_PARAM)
      },
      [linkedCustomerId],
    ),
  )
  return { openDialog, dialogProps: { ...state, onOpenChange } }
}

type PickProps = { busy: boolean; onPick: (customerId: string) => void }

/** Search and one tap: the pick itself creates the draft. */
function CustomerPick({ busy, onPick }: PickProps) {
  const { t } = useTranslation('sales')
  const [search, setSearch] = useState('')
  const debounced = useDebouncedValue(search.trim(), 250)
  const query = useCustomers(
    { page: 1, pageSize: CUSTOMER_PAGE_SIZE, search: debounced || undefined, filters: [] },
    { fresh: true },
  )
  const customers: Customer[] = query.data?.data ?? []
  const note = query.isError ? 'loadFailed' : query.isLoading ? 'loading' : customers.length === 0 ? 'empty' : null

  return (
    <div className="space-y-2">
      <Input
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('invoices.free.search')}
        aria-label={t('invoices.free.search')}
        className="h-11"
      />
      {note ? (
        <p role={note === 'loadFailed' ? 'alert' : 'status'} className="text-sm text-muted-foreground">
          {t(`invoices.free.${note}`)}
        </p>
      ) : (
        <ul className="max-h-72 space-y-1 overflow-y-auto" aria-label={t('invoices.free.search')}>
          {customers.map((customer) => (
            <li key={customer.id}>
              <Button
                type="button"
                variant="outline"
                data-action-id={ENTITY_ACTION_IDS.invoiceCreateFree}
                className="h-auto min-h-11 w-full justify-start whitespace-normal text-left"
                disabled={busy}
                onClick={() => onPick(customer.id)}
              >
                {formatCustomerName(customer)}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The customer is already known (customer file, Cmd+K): one button creates the draft. */
function LinkedCustomer({ customerId, busy, onPick }: PickProps & { customerId: string }) {
  const { t } = useTranslation('sales')
  const { data: customer, isError } = useCustomer<Customer>(customerId)
  if (isError) {
    return <p role="alert" className="text-sm text-destructive">{t('invoices.free.loadFailed')}</p>
  }
  if (!customer) {
    return <p role="status" className="text-sm text-muted-foreground">{t('invoices.free.loading')}</p>
  }
  return (
    <div className="space-y-3">
      <p className="font-medium">{formatCustomerName(customer)}</p>
      <Button
        type="button"
        data-action-id={ENTITY_ACTION_IDS.invoiceCreateFree}
        className="min-h-11"
        disabled={busy}
        onClick={() => onPick(customerId)}
      >
        {t('invoices.free.create')}
      </Button>
    </div>
  )
}

type DialogProps = { open: boolean; customerId: string; onOpenChange: (open: boolean) => void }

function FreeInvoiceForm({ customerId, onOpenChange }: Omit<DialogProps, 'open'>) {
  const navigate = useNavigate()
  const { t } = useTranslation('sales')
  const create = useCreateFreeInvoice()
  const pick = (id: string) =>
    create.mutate(id, {
      onSuccess: (draft) => {
        onOpenChange(false)
        navigate(APP_ROUTE_PATHS.salesInvoiceEdit.replace(':id', draft.id))
      },
    })

  return (
    <>
      {create.error ? (
        <p role="alert" className="text-sm text-destructive">{getErrorMessage(create.error, t('invoices.free.failed'))}</p>
      ) : null}
      {customerId ? (
        <LinkedCustomer customerId={customerId} busy={create.isPending} onPick={pick} />
      ) : (
        <CustomerPick busy={create.isPending} onPick={pick} />
      )}
    </>
  )
}

export function FreeInvoiceDialog({ open, ...form }: DialogProps) {
  const { t } = useTranslation('sales')
  return (
    <Dialog open={open} onOpenChange={form.onOpenChange}>
      <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('invoices.free.title')}</DialogTitle>
        </DialogHeader>
        <FreeInvoiceForm {...form} />
      </DialogContent>
    </Dialog>
  )
}
