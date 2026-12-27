import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { fetchReturnDocument, useCancelSupplierReturn, useSupplierReturn, type SupplierReturn, type SupplierReturnLine } from '@/api/supplier-returns'
import { PageLoader } from '@/components/ui/PageLoader'
import { Badge } from '@/components/ui/badge'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createSupplierReturnActions, type ReturnDialog as DialogName, type ReturnRunContext } from '@/features/actions/supplier-return-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { openBlobInNewTab, triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDate } from '@/lib/format'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { ApproveDialog } from './ApproveDialog'
import { CreditDialog } from './CreditDialog'
import { DeadlineBadge } from './DeadlineBadge'
import { CloseLineDialog, ResolveDialog } from './LineDialogs'
import { ReturnLineCard } from './ReturnLineCard'
import { SendDialog } from './SendDialog'

type OpenDialog = { name: DialogName } | { name: 'resolve' | 'close'; line: SupplierReturnLine } | null

const failed = (error: unknown) => toast.error(getErrorMessage(error))

function Dialogs({ record, dialog, runContext, onClose }: {
  record: SupplierReturn
  dialog: OpenDialog
  runContext: ReturnRunContext
  onClose: () => void
}) {
  if (!dialog) return null
  if ('line' in dialog) {
    const Line = dialog.name === 'resolve' ? ResolveDialog : CloseLineDialog
    return <Line returnId={record.id} line={dialog.line} onClose={onClose} />
  }
  if (dialog.name === 'approve') return <ApproveDialog record={record} onClose={onClose} />
  if (dialog.name === 'send') return <SendDialog record={record} runContext={runContext} onClose={onClose} />
  return <CreditDialog record={record} onClose={onClose} />
}

/** The facts of the return under its number. */
function Facts({ record }: { record: SupplierReturn }) {
  const { t } = useTranslation('finance')
  const sent = record.sentAt && t('supplierReturns.detail.sentOn', {
    date: formatDate(record.sentAt),
    via: t(`supplierReturns.via.${record.sentVia as 'EMAIL'}`),
  })
  const facts = [
    record.vendorName,
    t(`supplierReturns.sources.${record.source}`),
    sent,
    record.approvalNumber && `${t('supplierReturns.approvalNumber')}: ${record.approvalNumber}`,
    record.portalReference && `${t('supplierReturns.send.reference')}: ${record.portalReference}`,
    record.note,
    record.expectedAmount !== null && t('supplierReturns.line.expected', { amount: formatCurrency(record.expectedAmount) }),
    record.creditedAmount > 0 && t('supplierReturns.detail.credited', { amount: formatCurrency(record.creditedAmount) }),
  ].filter((fact): fact is string => Boolean(fact))
  return (
    <ul className='mb-4 space-y-1 text-sm'>
      {facts.map((fact) => <li key={fact}>{fact}</li>)}
      {record.purchaseOrderId && (
        <li>
          <Link className='inline-flex min-h-11 items-center underline' to={`/purchase-orders/${record.purchaseOrderId}`}>
            {t('supplierReturns.detail.order')}
          </Link>
        </li>
      )}
    </ul>
  )
}

function ReturnView({ record }: { record: SupplierReturn }) {
  const { t, i18n } = useTranslation('finance')
  const access = useAccess()
  const [dialog, setDialog] = useState<OpenDialog>(null)
  const cancel = useCancelSupplierReturn(record.id)
  const { mutate: cancelReturn } = cancel
  const actions = useMemo(() => createSupplierReturnActions(t), [t])
  const definitions = useMemo(() => [actions.send, actions.approve, actions.credit, actions.pdf, actions.cancel], [actions])
  const language = i18n.language.startsWith('en') ? 'en' : 'de'
  const context = useMemo<ReturnRunContext>(() => ({
    open: (name) => setDialog({ name }),
    cancel: () => cancelReturn(undefined, { onError: failed, onSuccess: () => toast.success(t('supplierReturns.detail.cancelled')) }),
    download: (kind) => {
      fetchReturnDocument(record.id, kind, language)
        .then(({ blob, filename }) => {
          if (kind === 'pdf') openBlobInNewTab(blob)
          else triggerBlobDownload(blob, filename ?? `${record.returnNumber}.txt`)
        })
        .catch(failed)
    },
  }), [cancelReturn, record.id, record.returnNumber, language, t])
  usePublishPageActions(definitions, record, context, access)
  return (
    <div className='p-4 md:p-6'>
      <div className={PAGE_HEADER_ROW}>
        <div className='flex flex-wrap items-center gap-2'>
          <h1 className='text-2xl font-semibold tracking-tight'>{record.returnNumber}</h1>
          <Badge variant='secondary'>{t(`supplierReturns.status.${record.status}`)}</Badge>
          <DeadlineBadge record={record} />
        </div>
        <div className='flex flex-wrap gap-2'>
          {definitions.map((action) => (
            <RegistryActionButton
              key={action.id}
              action={action}
              record={record}
              runContext={context}
              access={access}
              variant={action === actions.send ? 'default' : undefined}
              loading={action === actions.cancel && cancel.isPending}
            />
          ))}
        </div>
      </div>
      <Facts record={record} />
      <div className='grid gap-3'>
        {record.lines.map((line) => (
          <ReturnLineCard
            key={line.id}
            line={line}
            status={record.status}
            onResolve={() => setDialog({ name: 'resolve', line })}
            onClose={() => setDialog({ name: 'close', line })}
          />
        ))}
      </div>
      <Dialogs record={record} dialog={dialog} runContext={context} onClose={() => setDialog(null)} />
    </div>
  )
}

export default function SupplierReturnDetail() {
  const { t } = useTranslation('finance')
  const { id = '' } = useParams()
  const { data, isLoading } = useSupplierReturn(id)
  if (isLoading) return <PageLoader />
  if (!data) return <p role='alert' className='p-4 text-destructive'>{t('supplierReturns.loadFailed')}</p>
  return <ReturnView record={data} />
}
