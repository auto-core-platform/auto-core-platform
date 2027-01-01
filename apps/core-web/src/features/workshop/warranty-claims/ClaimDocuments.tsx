import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { can, type Access } from '@/access/access'
import { useClaimDocuments, type ClaimDocument } from '@/api/warranty-claim-documents'
import type { WarrantyClaim } from '@/api/types'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  createClaimDocumentActions,
  createClaimDocumentFileActions,
  createClaimDocumentRowActions,
  type ClaimDocumentContext,
} from '@/features/actions/warranty-claim-document-actions'
import { formatDateTime } from '@/lib/format'
import { ClaimPhotoPicker } from './ClaimPhotoPicker'
import { useClaimDocumentRunners } from './use-claim-documents'

const ACCEPTED = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.pdf,.heic,.heif'
const BUTTON = 'min-h-11 min-w-11 sm:pointer-fine:min-h-9'

type Runners = ReturnType<typeof useClaimDocumentRunners>

function DocumentRow({
  document,
  submitted,
  context,
  access,
}: {
  document: ClaimDocument
  /** Marks a file that went out with the submission. */
  submitted: boolean
  context: ClaimDocumentContext
  access: Access
}) {
  const { t } = useTranslation('workshop')
  const [open, remove] = useMemo(() => createClaimDocumentRowActions(t), [t])
  const rowContext = useMemo<ClaimDocumentContext>(
    () => ({ ...context, open: () => context.open({ id: document.id, name: document.fileName }) }),
    [context, document.id, document.fileName],
  )
  const buttonProps = { record: document, runContext: rowContext, access, variant: 'ghost', size: 'sm', className: BUTTON } as const

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid="claim-document">
      <div className="min-w-0 flex-1 basis-40">
        <div className="break-words font-medium">{document.fileName}</div>
        <div className="text-xs text-muted-foreground">
          {[document.uploadedBy, formatDateTime(document.uploadedAt)].filter(Boolean).join(' · ')}
        </div>
      </div>
      {submitted ? <Badge variant="outline">{t('warranty.documents.submitted')}</Badge> : null}
      <div className="flex">
        <RegistryActionButton action={open} {...buttonProps} labelClassName="sr-only" iconClassName="mr-0" />
        {document.removable ? (
          <RegistryActionButton action={remove} {...buttonProps} labelClassName="sr-only" iconClassName="mr-0" />
        ) : null}
      </div>
    </li>
  )
}

function DocumentList({
  query,
  closed,
  context,
  access,
}: {
  query: ReturnType<typeof useClaimDocuments>
  closed: boolean
  context: ClaimDocumentContext
  access: Access
}) {
  const { t } = useTranslation('workshop')
  if (query.data) {
    if (query.data.length === 0) return <p className="text-sm text-muted-foreground">{t('warranty.documents.empty')}</p>
    return (
      <ul className="divide-y text-sm">
        {query.data.map((document) => (
          <DocumentRow
            key={document.id}
            document={document}
            submitted={!closed && !document.removable}
            context={context}
            access={access}
          />
        ))}
      </ul>
    )
  }
  if (!query.isError) return <p className="text-sm text-muted-foreground">{t('warranty.documents.loading')}</p>
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      {t('warranty.documents.loadFailed')}
      <Button type="button" variant="outline" size="sm" className="min-h-11" data-action-exempt="ui-state" onClick={() => void query.refetch()}>
        {t('warranty.documents.retry')}
      </Button>
    </div>
  )
}

function UploadProgress({ uploads }: { uploads: Runners['uploads'] }) {
  const { t } = useTranslation('workshop')
  if (uploads.length === 0) return null
  return (
    <ul className="space-y-1 text-sm" aria-live="polite">
      {uploads.map((upload) => (
        <li key={upload.key} className={upload.error ? 'break-words text-destructive' : 'break-words'}>
          {upload.name}: {upload.error ?? t('warranty.documents.uploading')}
        </li>
      ))}
    </ul>
  )
}

function DeleteDocumentDialog({
  document,
  onClose,
  onConfirm,
}: {
  document: ClaimDocument | undefined
  onClose: () => void
  onConfirm: (documentId: string) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <AlertDialog open={Boolean(document)} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('warranty.documents.deleteFile')}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">{document?.fileName}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('warranty.editor.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => document && onConfirm(document.id)}>
            {t('warranty.documents.delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** The buttons, Cmd+K entries and the file picker of the section. */
function useDocumentActions(
  orderId: string,
  documents: ClaimDocument[],
  open: boolean,
  runners: Runners,
  access: Access,
  askDelete: (documentId: string) => void,
) {
  const { t } = useTranslation('workshop')
  const fileInput = useRef<HTMLInputElement>(null)
  // The runners change with every render; the ref keeps the published context stable.
  const runnersRef = useRef(runners)
  useEffect(() => {
    runnersRef.current = runners
  })
  const context = useMemo<ClaimDocumentContext>(
    () => ({
      pickFiles: () => fileInput.current?.click(),
      downloadAll: () => runnersRef.current.downloadAll(),
      open: (file) => runnersRef.current.open(file),
      remove: askDelete,
    }),
    [askDelete],
  )
  const hasFiles = documents.length > 0
  const [add, downloadAll] = useMemo(() => createClaimDocumentActions(t, { open, hasFiles }), [t, open, hasFiles])
  const definitions = useMemo(() => {
    const target = (document: ClaimDocument) => ({ id: document.id, name: document.fileName })
    return [
      add,
      downloadAll,
      ...createClaimDocumentFileActions(t, {
        open: documents.map(target),
        remove: documents.filter((document) => document.removable).map(target),
      }),
    ]
  }, [t, add, downloadAll, documents])
  const record = useMemo(() => ({ id: orderId }), [orderId])
  usePublishCurrentRecordActions('workshop_order', record, definitions, context, access, t('warranty.documents.title'))
  return { fileInput, context, add, downloadAll, record }
}

const NO_DOCUMENTS: ClaimDocument[] = []

function ClaimDocumentsSection({
  orderId,
  orderNumber,
  claim,
  access,
}: {
  orderId: string
  orderNumber: string
  claim: WarrantyClaim
  access: Access
}) {
  const { t } = useTranslation('workshop')
  const ref = { orderId, claimId: claim.id }
  const closed = claim.status === 'CLOSED'
  const writable = !closed && can(access, 'warranty_claim.update')
  const query = useClaimDocuments(ref, claim.status)
  const documents = query.data ?? NO_DOCUMENTS
  const runners = useClaimDocumentRunners(ref, `${orderNumber}-${t('warranty.documents.title')}.zip`)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const { fileInput, context, add, downloadAll, record } = useDocumentActions(
    orderId,
    documents,
    writable,
    runners,
    access,
    setDeleteId,
  )

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    void runners.addFiles(Array.from(event.target.files ?? []))
    // The same file can be picked again after a failure.
    event.target.value = ''
  }
  const buttonProps = { record, runContext: context, access, variant: 'outline', size: 'sm', className: BUTTON } as const

  return (
    <section aria-labelledby="warranty-claim-documents" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="warranty-claim-documents" className="text-sm font-medium">
          {t('warranty.documents.title')}
        </h3>
        <div className="flex flex-wrap gap-2">
          {writable ? <RegistryActionButton action={add} {...buttonProps} /> : null}
          <RegistryActionButton action={downloadAll} {...buttonProps} />
        </div>
      </div>
      <input ref={fileInput} type="file" accept={ACCEPTED} multiple hidden data-testid="claim-document-file-input" onChange={onPick} />
      <UploadProgress uploads={runners.uploads} />
      <DocumentList query={query} closed={closed} context={context} access={access} />
      {writable && query.data ? (
        <ClaimPhotoPicker
          orderId={orderId}
          documents={query.data}
          pending={runners.photos.pending}
          onToggle={(photoId, selected) => void runners.photos.toggle(photoId, selected)}
        />
      ) : null}
      <DeleteDocumentDialog
        document={documents.find((document) => document.id === deleteId)}
        onClose={() => setDeleteId(null)}
        onConfirm={(documentId) => void runners.remove(documentId)}
      />
    </section>
  )
}

/** AUT-4232: evidence and the manufacturer's answer, filed with the claim. */
export function ClaimDocuments(props: Parameters<typeof ClaimDocumentsSection>[0]) {
  return can(props.access, 'warranty_claim.read') ? <ClaimDocumentsSection {...props} /> : null
}
