import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusBadge } from '@/components/status/StatusBadge'
import { creditNoteStatusLabel } from '@/pages/finance/credit-note-status-label'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateShort } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'

export function RelatedCreditNotesCard({ creditContext }: { creditContext?: InvoiceCreditContextResponseDto }) {
  const { t } = useTranslation('sales')
  const { t: tFinance } = useTranslation('finance')

  if (!creditContext || creditContext.creditNotes.length === 0) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('invoices.detail.relatedCreditNotes')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {creditContext.creditNotes.map((creditNote) => (
          <div
            key={creditNote.id}
            className="flex flex-col gap-2 rounded-md border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
          >
            <div className="min-w-0 space-y-1">
              <Link
                to={APP_ROUTE_PATHS.creditNoteDetail.replace(':id', creditNote.id)}
                className="whitespace-nowrap font-medium text-primary hover:underline"
              >
                {creditNote.creditNumber ??
                  t('shared.creditDraftLabel', { date: formatDateShort(creditNote.date, { timeZone: 'UTC' }) })}
              </Link>
              <div className="text-sm text-muted-foreground">{creditNote.reason}</div>
            </div>
            <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
              <div className="text-sm font-medium">
                {formatCurrency(Number(creditNote.totalGross))}
              </div>
              <StatusBadge status={creditNote.status} label={creditNoteStatusLabel(tFinance, creditNote.status)} />
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
