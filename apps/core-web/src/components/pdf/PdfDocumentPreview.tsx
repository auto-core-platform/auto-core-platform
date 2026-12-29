import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createPdfPreviewActions } from '@/features/actions/pdf-preview-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { PdfFrame } from './PdfFrame'

const NO_RECORD = {}

/** The framed preview of a customer document, with the way to the full document in a new tab. */
export function PdfDocumentPreview({
  pdf,
  title,
  fileName,
  testId,
}: {
  pdf: Blob
  title: string
  fileName: string
  testId: string
}) {
  const { t } = useTranslation('common')
  const access = useAccess()
  const definitions = useMemo(() => createPdfPreviewActions(t), [t])
  const context = useMemo(() => ({ pdf, fileName }), [pdf, fileName])
  usePublishPageActions(definitions, NO_RECORD, context, access)

  return (
    <div className='space-y-2'>
      {/* Beside the close button of the dialog, not under it. */}
      <div className='flex justify-end pr-14'>
        {definitions.map((action) => (
          <RegistryActionButton key={action.id} action={action} record={NO_RECORD} runContext={context} access={access} />
        ))}
      </div>
      <PdfFrame pdf={pdf} title={title} className='h-[70vh]' testId={testId} />
    </div>
  )
}
