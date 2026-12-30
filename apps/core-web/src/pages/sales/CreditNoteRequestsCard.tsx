import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { CreditNoteRequest } from '@/api/credit-note-requests'
import { CreditNoteRequestSummary } from '@/components/finance/credit-note-request-summary'
import { PageCard } from '@/components/page/PageCard'
import { StatusBadge } from '@/components/status/StatusBadge'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency } from '@/lib/utils'

/** Where a request stands: asked, rejected, or what became of the draft it turned into. */
function requestState(request: CreditNoteRequest) {
  if (request.status === 'OPEN') return { tone: 'PENDING', key: 'open' } as const
  if (request.status === 'REJECTED') return { tone: 'REJECTED', key: 'rejected' } as const
  if (request.creditNoteStatus === 'FINALIZED') return { tone: 'FINALIZED', key: 'issued' } as const
  if (request.creditNoteStatus === 'VOID') return { tone: 'VOID', key: 'voided' } as const
  // AUT-2954: a reversed credit note no longer credits anything.
  if (request.creditNoteStatus === 'REVERSED') return { tone: 'VOID', key: 'reversed' } as const
  return { tone: 'DRAFT', key: 'draft' } as const
}

function RequestRow({ request }: { request: CreditNoteRequest }) {
  const { t } = useTranslation('finance')
  const state = requestState(request)
  return (
    <li className="space-y-1 py-2 first:pt-0 last:pb-0">
      <div className="min-w-0 space-y-1">
        <CreditNoteRequestSummary request={request} />
        {request.rejectionReason ? (
          <p className="break-words text-sm">{t('creditNotes.requests.rejectedBecause', { reason: request.rejectionReason })}</p>
        ) : null}
        {request.creditNoteId ? (
          <Link
            to={APP_ROUTE_PATHS.creditNoteDetail.replace(':id', request.creditNoteId)}
            className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline"
          >
            {request.creditNumber ?? t('creditNotes.requests.openCreditNote')}
          </Link>
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">{formatCurrency(Number(request.totalGross))}</span>
        <StatusBadge status={state.tone} label={t(`creditNotes.requests.status.${state.key}`)} />
      </div>
    </li>
  )
}

/** AUT-2952: the service advisor sees on the invoice what became of each request. */
export function CreditNoteRequestsCard({ requests = [] }: { requests?: CreditNoteRequest[] }) {
  const { t } = useTranslation('finance')
  if (requests.length === 0) return null
  return (
    <PageCard title={t('creditNotes.requests.cardTitle')} testId="invoice-credit-note-requests">
      <ul className="divide-y">
        {requests.map((request) => (
          <RequestRow key={request.id} request={request} />
        ))}
      </ul>
    </PageCard>
  )
}
