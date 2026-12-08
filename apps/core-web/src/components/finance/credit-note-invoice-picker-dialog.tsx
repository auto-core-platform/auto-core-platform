import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { formatInvoiceCustomerName } from '@/api/invoice-list'
import { useInvoice, useInvoiceCursorList } from '@/api/sales'
import { useInvoiceCreditContext } from '@/api/useCreditNotes'
import type { Invoice } from '@/api/types'
import { CreateCreditNoteDialog } from '@/components/finance/create-credit-note-dialog-content'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { formatDateShort } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { isInvoiceCreditEligible } from '@/features/actions/invoice-actions'

const CREDITABLE_STATUSES = 'FINALIZED,ISSUED,PAID'
const MAX_RESULTS = 8
const SEARCH_DEBOUNCE_MS = 250

type CreditNoteInvoicePickerDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (creditNoteId: string) => void
}

function useDebouncedValue(value: string) {
  const [debounced, setDebounced] = React.useState(value)
  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [value])
  return debounced
}

function InvoiceResultRow({
  invoice,
  disabled,
  onPick,
}: {
  invoice: Invoice
  disabled: boolean
  onPick: (invoiceId: string) => void
}) {
  const { t } = useTranslation('finance')
  const { data: creditContext } = useInvoiceCreditContext(invoice.id)
  const fullyCredited = creditContext?.coverageStatus === 'FULLY_CREDITED'

  return (
    <li>
      <button
        type="button"
        disabled={disabled || fullyCredited}
        onClick={() => onPick(invoice.id)}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className="min-w-0">
          <span className="block font-medium">
            {invoice.invoice_number ?? invoice.id.slice(0, 8)}
          </span>
          <span className="block truncate text-sm text-muted-foreground">
            {formatInvoiceCustomerName(invoice)} · {formatDateShort(invoice.date)}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="text-sm font-medium">{formatCurrency(Number(invoice.total_gross))}</span>
          {fullyCredited ? (
            <Badge variant="secondary">{t('creditNotes.picker.fullyCredited')}</Badge>
          ) : null}
        </span>
      </button>
    </li>
  )
}

function InvoiceSearchResults({
  search,
  disabled,
  onPick,
}: {
  search: string
  disabled: boolean
  onPick: (invoiceId: string) => void
}) {
  const { t } = useTranslation('finance')
  const list = useInvoiceCursorList(
    {
      search: search.trim() || undefined,
      status: CREDITABLE_STATUSES,
      sortField: 'date',
      sortDirection: 'desc',
    },
    true,
  )
  const rows = list.rows.filter(isInvoiceCreditEligible).slice(0, MAX_RESULTS)

  if (list.tableProps.isError) {
    return <p role="alert" className="text-sm text-destructive">{t('creditNotes.picker.error')}</p>
  }
  if (!list.tableProps.isLoading && rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('creditNotes.picker.empty')}</p>
  }
  return (
    <ul className="space-y-2" aria-busy={list.tableProps.isLoading}>
      {rows.map((invoice) => (
        <InvoiceResultRow key={invoice.id} invoice={invoice} disabled={disabled} onPick={onPick} />
      ))}
    </ul>
  )
}

export function CreditNoteInvoicePickerDialog({
  open,
  onOpenChange,
  onCreated,
}: CreditNoteInvoicePickerDialogProps) {
  const { t } = useTranslation('finance')
  const [search, setSearch] = React.useState('')
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const debouncedSearch = useDebouncedValue(search)
  const detail = useInvoice(selectedId ?? '')
  const invoice = selectedId ? detail.data : undefined

  React.useEffect(() => {
    if (!open) {
      setSearch('')
      setSelectedId(null)
    }
  }, [open])

  React.useEffect(() => {
    if (selectedId && detail.isError) {
      toast.error(t('creditNotes.picker.loadFailed'))
      setSelectedId(null)
    }
  }, [detail.isError, selectedId, t])

  return (
    <>
      <Dialog open={open && !invoice} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('creditNotes.picker.title')}</DialogTitle>
          </DialogHeader>
          <Input
            type="search"
            aria-label={t('creditNotes.picker.searchLabel')}
            placeholder={t('creditNotes.picker.searchPlaceholder')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <div className="max-h-[60vh] overflow-y-auto">
            <InvoiceSearchResults
              search={debouncedSearch}
              disabled={Boolean(selectedId)}
              onPick={setSelectedId}
            />
          </div>
        </DialogContent>
      </Dialog>
      {invoice ? (
        <CreateCreditNoteDialog
          invoice={invoice}
          open={open}
          onOpenChange={onOpenChange}
          onCreated={onCreated}
        />
      ) : null}
    </>
  )
}
