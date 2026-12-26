import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import {
  useLegacyDocument,
  type LegacyDocumentDetail,
  type LegacyDocumentJob,
  type LegacyDocumentScope,
} from '@/api/legacy-documents'
import { formatDate } from '@/lib/format'
import { formatCurrency } from '@/lib/format/display'
import { translateEnum } from '@/lib/i18n/enum-labels'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { LegacyCorrectionLinks } from './LegacyCorrectionLinks'
import { createLegacyDocumentActions, type LegacyActionRecord } from './legacy-document-actions'
import { formatLegacyQuantity, signedGross } from './legacy-history-model'

function JobBlock({ job }: { job: LegacyDocumentJob }) {
  const { t } = useTranslation()
  return (
    <section className='space-y-2 rounded-md border p-3' aria-label={job.job_no ?? t('legacyHistory.noJob')}>
      <header className='flex flex-wrap items-center gap-2 text-sm font-medium'>
        <span>{job.job_no ? t('legacyHistory.job', { number: job.job_no }) : t('legacyHistory.noJob')}</span>
        {job.cost_bearer ? <Badge variant='secondary'>{translateEnum('costBearer', job.cost_bearer)}</Badge> : null}
      </header>
      {job.job_text ? <p className='whitespace-pre-wrap text-sm text-muted-foreground'>{job.job_text}</p> : null}
      <ul className='divide-y divide-border text-sm'>
        {job.lines.map((line) => (
          <li key={line.line_no} className='flex items-start justify-between gap-3 py-1.5'>
            <span className='min-w-0 break-words'>
              {line.code ? `${line.code} · ` : ''}
              {line.description}
              {line.line_type === 'TEXT' ? null : (
                <span className='text-muted-foreground'>{` · ${formatLegacyQuantity(line.quantity, line.unit)}`}</span>
              )}
            </span>
            <span className='shrink-0 tabular-nums'>{formatCurrency(line.net)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function DocumentBody({
  doc,
  scope,
  onOpen,
}: {
  doc: LegacyDocumentDetail
  scope: LegacyDocumentScope
  onOpen: (id: string) => void
}) {
  const { t } = useTranslation()
  const access = useAccess()
  const navigate = useNavigate()
  const actions = useMemo(() => createLegacyDocumentActions(t), [t])
  const pageId = scope.vehicleId ?? scope.customerId ?? doc.id
  const record = useMemo<LegacyActionRecord>(() => ({ id: pageId, doc }), [pageId, doc])
  const definitions = useMemo(() => [actions.downloadPdf, actions.createCorrection], [actions])
  useRegistryActionParam(definitions, record, navigate, access)
  usePublishCurrentRecordActions(
    scope.vehicleId ? 'vehicle' : 'customer',
    record,
    definitions,
    navigate,
    access,
    doc.doc_no,
  )
  return (
    <div className='space-y-3'>
      <p className='text-sm font-medium'>{t('legacyHistory.banner')}</p>
      <dl className='grid grid-cols-2 gap-x-3 gap-y-1 text-sm'>
        <dt className='text-muted-foreground'>{t('legacyHistory.date')}</dt>
        <dd>{formatDate(doc.doc_date)}</dd>
        {doc.due_date ? (
          <>
            <dt className='text-muted-foreground'>{t('legacyHistory.dueDate')}</dt>
            <dd>{formatDate(doc.due_date)}</dd>
          </>
        ) : null}
        <dt className='text-muted-foreground'>{t('legacyHistory.total')}</dt>
        <dd className='tabular-nums'>{formatCurrency(signedGross(doc))}</dd>
        <dt className='text-muted-foreground'>{t('legacyHistory.retainUntil')}</dt>
        <dd>{formatDate(doc.retain_until)}</dd>
      </dl>
      <LegacyCorrectionLinks doc={doc} onOpen={onOpen} />
      {doc.legal_hold ? <Badge variant='outline'>{t('legacyHistory.legalHold')}</Badge> : null}
      {doc.jobs.length === 0 ? (
        <p className='whitespace-pre-wrap text-sm'>{doc.summary_text ?? t('legacyHistory.noDetail')}</p>
      ) : (
        doc.jobs.map((job) => <JobBlock key={job.job_no ?? 'none'} job={job} />)
      )}
      <div className='flex flex-wrap gap-2'>
        <RegistryActionButton
          className='min-h-11'
          action={actions.downloadPdf}
          record={record}
          runContext={navigate}
          access={access}
        />
        <RegistryActionButton
          className='min-h-11'
          action={actions.createCorrection}
          record={record}
          runContext={navigate}
          access={access}
        />
      </div>
    </div>
  )
}

export function LegacyDocumentDialog({
  id,
  scope,
  onClose,
  onOpen,
}: {
  id: string | null
  scope: LegacyDocumentScope
  onClose: () => void
  onOpen: (id: string) => void
}) {
  const { t } = useTranslation()
  const query = useLegacyDocument(id)
  return (
    <Dialog open={id !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>{query.data ? query.data.doc_no : t('legacyHistory.title')}</DialogTitle>
          <DialogDescription className='sr-only'>{t('legacyHistory.readOnly')}</DialogDescription>
        </DialogHeader>
        {query.isPending ? <Skeleton className='h-24' /> : null}
        {query.isError ? (
          <p role='alert' className='text-sm text-destructive'>
            {t('legacyHistory.loadError')}
          </p>
        ) : null}
        {query.data ? <DocumentBody doc={query.data} scope={scope} onOpen={onOpen} /> : null}
      </DialogContent>
    </Dialog>
  )
}
