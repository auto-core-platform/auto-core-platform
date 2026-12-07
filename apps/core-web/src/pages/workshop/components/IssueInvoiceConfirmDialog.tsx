import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { formatCurrency } from '@/lib/utils'
import type { Invoice } from '@/api/types'

export interface IssueInvoiceTotals {
  discount: number
  net: number
  tax: number
  gross: number
}

interface IssueInvoiceConfirmDialogProps {
  open: boolean
  invoice: Invoice | null | undefined
  totals: IssueInvoiceTotals
  isIssuing: boolean
  onCancel: () => void
  onConfirm: () => void
}

function recipientName(customer: Invoice['customer'] | undefined): string {
  if (!customer) return ''
  if (customer.type === 'COMPANY' && customer.company_name) return customer.company_name
  return `${customer.first_name} ${customer.last_name}`.trim()
}

function SummaryRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? 'flex justify-between gap-4 font-semibold' : 'flex justify-between gap-4'}>
      <dt className='text-muted-foreground'>{label}</dt>
      <dd className='tabular-nums'>{value}</dd>
    </div>
  )
}

/** Summary and confirmation before the final invoice number is assigned from the checkout. */
export function IssueInvoiceConfirmDialog({
  open,
  invoice,
  totals,
  isIssuing,
  onCancel,
  onConfirm,
}: IssueInvoiceConfirmDialogProps) {
  const { t } = useTranslation(['workshop', 'common', 'sales'])
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && !isIssuing && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('sales:invoiceEditor.finalizeDialog.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('workshop:issueConfirm.finalNote')}</AlertDialogDescription>
        </AlertDialogHeader>
        <dl className='space-y-1 text-sm' data-testid='issue-confirm-summary'>
          <SummaryRow label={t('workshop:issueConfirm.recipient')} value={recipientName(invoice?.customer) || '–'} />
          {totals.discount > 0 && (
            <SummaryRow label={t('workshop:checkoutSummary.colDiscount')} value={`−${formatCurrency(totals.discount)}`} />
          )}
          <SummaryRow label={t('workshop:checkoutSummary.net')} value={formatCurrency(totals.net)} />
          <SummaryRow label={t('workshop:checkoutSummary.vat')} value={formatCurrency(totals.tax)} />
          <SummaryRow label={t('workshop:estimateList.columns.total')} value={formatCurrency(totals.gross)} strong />
        </dl>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isIssuing} className='max-sm:min-h-11'>
            {t('common:actions.cancel')}
          </AlertDialogCancel>
          <Button
            type='button'
            variant='destructive'
            className='max-sm:min-h-11'
            disabled={isIssuing}
            aria-busy={isIssuing}
            onClick={onConfirm}
          >
            {isIssuing ? <Loader2 className='mr-2 h-4 w-4 animate-spin' /> : null}
            {t('workshop:checkoutSummary.issue')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
