import { useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import {
  useTyreDisposal,
  useTyreDisposalStep,
  useUploadTyreSetDocument,
  type TyreDisposal,
  type TyreDisposalRecord,
  type TyreDisposalStep,
  type TyreSetDocument,
} from '@/api/tyre-disposal'
import type { TyreSet } from '@/api/tyre-storage'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createTyreDisposalActions,
  type TyreDisposalActionContext,
  type TyreDisposalActionRecord,
} from '@/features/actions/tyre-disposal-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'
import { DOCUMENT_ACCEPT } from './disposal-form'

/** Records that still say something about the set; a cancelled or taken-back one does not. */
function shownRecord(record: TyreDisposalRecord | null | undefined, disposed: boolean): TyreDisposalRecord | null {
  if (!record) return null
  const relevant = disposed ? record.state === 'DISPOSED' : record.state === 'PENDING' || record.state === 'OBJECTED'
  return relevant ? record : null
}

function ConsentDetails({ record }: { record: TyreDisposalRecord }) {
  const { t } = useTranslation('inventory')
  const date = formatIsoDateOnly(record.consentDate)
  return (
    <div className="space-y-1">
      <p>{t('tyreStorage.disposal.reasonLine', { value: record.reason })}</p>
      <p>
        {record.consentType === 'VERBAL'
          ? t('tyreStorage.disposal.consentVerbal', {
              date, time: record.consentTime, person: record.personName, staff: record.staffName,
            })
          : t('tyreStorage.disposal.consentWritten', { date })}
      </p>
    </div>
  )
}

function StateLine({ record }: { record: TyreDisposalRecord }) {
  const { t } = useTranslation('inventory')
  if (record.state === 'OBJECTED') return <p className="font-medium">{t('tyreStorage.disposal.objected')}</p>
  if (record.state !== 'PENDING' || !record.earliestDisposalOn) return null
  return (
    <p className="font-medium text-destructive">
      {t('tyreStorage.disposal.pendingFrom', { date: formatIsoDateOnly(record.earliestDisposalOn) })}
    </p>
  )
}

function DocumentList({ documents }: { documents: TyreSetDocument[] }) {
  const { t } = useTranslation('inventory')
  if (documents.length === 0) return null
  return (
    <ul className="space-y-1">
      {documents.map((document) => {
        const name = `${t(`tyreStorage.disposal.kind.${document.kind}`)}: ${document.filename}`
        return (
          <li key={document.id} className="break-all">
            {document.url ? (
              <a href={document.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-primary underline underline-offset-2">
                {name}
              </a>
            ) : (
              <span>{name}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function useDisposalRunners(tyreSetId: string) {
  const { t } = useTranslation('inventory')
  const step = useTyreDisposalStep(tyreSetId)
  const upload = useUploadTyreSetDocument(tyreSetId)
  const { mutateAsync: runStep } = step
  const { mutateAsync: runUpload } = upload

  const runners = useMemo(() => {
    const report = async (work: Promise<unknown>, done: string) => {
      try {
        await work
        toast.success(done)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('tyreStorage.disposal.failed')))
      }
    }
    const run = (name: TyreDisposalStep) => void report(runStep(name), t(`tyreStorage.disposal.done.${name}`))
    return {
      run,
      attachProof: (file: File) => void report(runUpload({ file, kind: 'DISPOSER_PROOF' }), t('tyreStorage.disposal.proofSaved')),
    }
  }, [runStep, runUpload, t])
  return { ...runners, pending: step.isPending || upload.isPending }
}

function waitingReason(record: TyreDisposalRecord | null, canComplete: boolean) {
  if (record?.state !== 'PENDING' || canComplete) return null
  return record.confirmationSent ? 'waiting' : 'notSent'
}

function DisposalActions({ tyreSet, access, data, record }: {
  tyreSet: TyreSet
  access: Access
  data: TyreDisposal
  record: TyreDisposalRecord | null
}) {
  const { t } = useTranslation('inventory')
  const fileInput = useRef<HTMLInputElement>(null)
  const { run, attachProof, pending } = useDisposalRunners(tyreSet.id)
  const actions = useMemo(() => createTyreDisposalActions(t, data.revertAsManager), [t, data.revertAsManager])
  const definitions = useMemo(() => Object.values(actions), [actions])
  const isPending = record?.state === 'PENDING'
  const actionRecord = useMemo<TyreDisposalActionRecord>(
    () => ({
      id: tyreSet.id,
      pending: isPending,
      canComplete: data.canComplete,
      disposed: tyreSet.status === 'DISPOSED',
      canRevert: data.canRevert,
    }),
    [tyreSet.id, tyreSet.status, isPending, data.canComplete, data.canRevert],
  )
  const context = useMemo<TyreDisposalActionContext>(
    () => ({
      object: () => run('objection'),
      complete: () => run('complete'),
      revert: () => run('revert'),
      pickProof: () => fileInput.current?.click(),
    }),
    [run],
  )
  usePublishCurrentRecordActions('tyre_set', actionRecord, definitions, context, access, tyreSet.label)

  const blocked = waitingReason(record, data.canComplete)
  const reason = blocked ? t(`tyreStorage.disposal.blocked.${blocked}`) : null
  const shared = { record: actionRecord, runContext: context, access, className: 'min-h-11', loading: false, disabled: pending }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-2">
        <RegistryActionButton action={actions.objection} {...shared} />
        <RegistryActionButton action={actions.complete} {...shared} variant="destructive"
          disabled={pending || !data.canComplete}
          aria-describedby={disabledReasonDescribedBy('tyre-disposal-waiting', reason)} />
        <RegistryActionButton action={actions.revert} {...shared} />
        <RegistryActionButton action={actions.proof} {...shared} />
      </div>
      <DisabledReason id="tyre-disposal-waiting" reason={reason} />
      <input ref={fileInput} type="file" accept={DOCUMENT_ACCEPT} className="hidden" data-testid="tyre-disposal-proof-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) attachProof(file)
        }} />
    </div>
  )
}

function DisposalLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation(['inventory', 'common'])
  return (
    <div className="no-print space-y-2">
      <p role="alert" className="text-sm text-destructive">{t('inventory:tyreStorage.disposal.loadFailed')}</p>
      <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onRetry}>
        {t('common:actions.retry')}
      </Button>
    </div>
  )
}

/** Consent, waiting period, undo and documents of a set that is marked or disposed of (AUT-4168). */
export function TyreDisposalCard({ tyreSet, access }: { tyreSet: TyreSet; access: Access }) {
  const { t } = useTranslation('inventory')
  const disposed = tyreSet.status === 'DISPOSED'
  // A disposed set without a record (disposed before AUT-4168) can still be taken back.
  const { data, isError, refetch } = useTyreDisposal(tyreSet.id, disposed || Boolean(tyreSet.hasDisposalRecord))
  if (isError) return <DisposalLoadError onRetry={() => void refetch()} />
  // An answer without the document list is not a disposal record (e.g. a proxy page): show nothing, not a crash.
  if (!data?.documents) return null
  const record = shownRecord(data.record, disposed)
  if (!disposed && !record && data.documents.length === 0) return null

  return (
    <Card className="no-print order-1" data-testid="tyre-disposal-card">
      <CardHeader>
        <CardTitle>{t('tyreStorage.disposal.cardTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {record ? (
          <>
            <StateLine record={record} />
            <ConsentDetails record={record} />
          </>
        ) : null}
        <DocumentList documents={data.documents} />
        <DisposalActions tyreSet={tyreSet} access={access} data={data} record={record} />
      </CardContent>
    </Card>
  )
}
