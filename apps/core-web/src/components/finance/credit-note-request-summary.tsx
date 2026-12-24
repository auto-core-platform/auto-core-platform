import { useTranslation } from 'react-i18next'
import type { CreditNoteRequest } from '@/api/credit-note-requests'
import { formatDateTime, formatQuantity } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'

/** Reason, positions, person and time of one request; shared by the invoice card and the queue. */
export function CreditNoteRequestSummary({ request }: { request: CreditNoteRequest }) {
  const { t } = useTranslation('finance')
  return (
    <div className="min-w-0 space-y-1 text-sm">
      <p className="break-words">{request.reason}</p>
      <ul className="text-muted-foreground">
        {request.mode === 'FULL' ? <li>{t('creditNotes.requests.fullInvoice')}</li> : null}
        {request.lines.map((line, index) => (
          <li key={index} className="break-words">
            {line.description}
            {' · '}
            {line.netAmount
              ? t(request.amountsAreGross ? 'creditNotes.requests.grossAmount' : 'creditNotes.requests.netAmount', {
                  amount: formatCurrency(Number(line.netAmount)),
                })
              : t('creditNotes.requests.quantity', { quantity: formatQuantity(Number(line.quantity)) })}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {[request.requestedByName, formatDateTime(request.requestedAt)].filter(Boolean).join(' · ')}
      </p>
    </div>
  )
}
