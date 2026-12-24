import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { CREDIT_NOTE_REQUEST_ROW_PREFIX } from '@/components/global-search/global-search-record-route'
import {
  useConvertCreditNoteRequest,
  useOpenCreditNoteRequests,
  type CreditNoteRequest,
} from '@/api/credit-note-requests'
import { CreditNoteRequestSummary } from '@/components/finance/credit-note-request-summary'
import { Button } from '@/components/ui/button'
import { createCreditNoteRequestActions } from '@/features/actions/credit-note-request-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canReadCreditNotes } from '@/lib/credit-note-quantity'
import { getErrorMessage } from '@/lib/error-utils'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'
import { formatCurrency } from '@/lib/utils'
import { CreditNoteRequestRejectDialog } from './CreditNoteRequestReject'

function useConvert() {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const mutation = useConvertCreditNoteRequest()
  const { mutateAsync } = mutation
  const convert = useCallback(async (request: CreditNoteRequest) => {
    try {
      const creditNote = await mutateAsync(request.id)
      toast.success(t('creditNotes.createDialog.toast.created'))
      navigate(APP_ROUTE_PATHS.creditNoteDetail.replace(':id', creditNote.id))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('creditNotes.createDialog.toast.createFailed')))
    }
  }, [mutateAsync, navigate, t])
  return { convert, pendingId: mutation.isPending ? mutation.variables : null }
}

function QueueRow({
  request,
  converting,
  onConvert,
  onReject,
}: {
  request: CreditNoteRequest
  converting: boolean
  onConvert: (request: CreditNoteRequest) => void
  onReject: (request: CreditNoteRequest) => void
}) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = useMemo(() => createCreditNoteRequestActions(t), [t])
  const context = { onConvert, onReject }
  return (
    <li
      data-table-row="true"
      data-row-id={`${CREDIT_NOTE_REQUEST_ROW_PREFIX}${request.id}`}
      className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start sm:justify-between"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-x-3">
          <Link
            to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', request.invoiceId)}
            className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
          >
            {request.invoiceNumber}
          </Link>
          <span className="text-sm">{request.customerName}</span>
          <span className="text-sm font-medium">{formatCurrency(Number(request.totalGross))}</span>
        </div>
        <CreditNoteRequestSummary request={request} />
      </div>
      <div className="flex shrink-0 gap-2 max-sm:flex-col">
        <RegistryActionButton action={actions.convert} record={request} runContext={context} access={access} variant="default" loading={converting} />
        <RegistryActionButton action={actions.reject} record={request} runContext={context} access={access} />
      </div>
    </li>
  )
}

const NO_REQUESTS: CreditNoteRequest[] = []

/** Offers each visible request's decisions in Cmd+K while its row is focused; same definitions as the row buttons. */
function usePublishRequestDecisions(
  requests: CreditNoteRequest[],
  onConvert: (request: CreditNoteRequest) => void,
  onReject: (request: CreditNoteRequest) => void,
) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const definitions = useMemo(() => Object.values(createCreditNoteRequestActions(t)), [t])
  const context = useMemo(() => ({ onConvert, onReject }), [onConvert, onReject])
  usePublishMountedRecordActions('credit_note_request', requests, definitions, context, access, t('creditNotes.requests.palette'))
}

/** AUT-2952: open credit note requests, above the credit note list. Hidden while there are none. */
export function CreditNoteRequestsQueue() {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const query = useOpenCreditNoteRequests(canReadCreditNotes(access))
  const { convert, pendingId } = useConvert()
  const [rejecting, setRejecting] = useState<CreditNoteRequest | null>(null)
  const onConvert = useCallback((request: CreditNoteRequest) => void convert(request), [convert])
  usePublishRequestDecisions(query.data?.data ?? NO_REQUESTS, onConvert, setRejecting)

  if (query.isError) {
    return (
      <div role="alert" className={`mb-4 flex flex-wrap items-center gap-3 rounded-md border px-4 py-3 text-sm ${PHONE_TOUCH_CONTROLS}`}>
        <span>{t('creditNotes.requests.loadFailed')}</span>
        <Button variant="outline" size="sm" data-action-exempt="ui-state" onClick={() => void query.refetch()}>
          {t('creditNotes.requests.retry')}
        </Button>
      </div>
    )
  }
  if (!query.data?.total) return null

  return (
    <section aria-labelledby="credit-note-requests-heading" className={`mb-4 rounded-md border ${PHONE_TOUCH_CONTROLS}`}>
      <h2 id="credit-note-requests-heading" className="border-b px-4 py-3 text-base font-semibold">
        {t('creditNotes.requests.queueTitle', { total: query.data.total })}
      </h2>
      <ul className="divide-y">
        {query.data.data.map((request) => (
          <QueueRow
            key={request.id}
            request={request}
            converting={pendingId === request.id}
            onConvert={onConvert}
            onReject={setRejecting}
          />
        ))}
      </ul>
      {rejecting ? <CreditNoteRequestRejectDialog request={rejecting} onClose={() => setRejecting(null)} /> : null}
    </section>
  )
}
