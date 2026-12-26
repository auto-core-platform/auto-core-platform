import { useTranslation } from 'react-i18next'
import type { LegacyDocumentDetail } from '@/api/legacy-documents'
import { Button } from '@/components/ui/button'

type Link = NonNullable<LegacyDocumentDetail['corrected_document']>

function DocumentLink({ link, onOpen }: { link: Link; onOpen: (id: string) => void }) {
  const { t } = useTranslation()
  return (
    <Button
      type='button'
      variant='link'
      className='h-auto min-h-11 min-w-11 whitespace-normal break-all px-1'
      aria-label={t('legacyHistory.openAria', { number: link.doc_no })}
      data-action-exempt='ui-state'
      onClick={() => onOpen(link.id)}
    >
      {link.doc_no}
    </Button>
  )
}

/** "Corrects invoice …" on a credit memo and "Credited by …" on the invoice. An unknown number stays text. */
export function LegacyCorrectionLinks({
  doc,
  onOpen,
}: {
  doc: Pick<LegacyDocumentDetail, 'corrected_doc_no' | 'corrected_document' | 'credited_by'>
  onOpen: (id: string) => void
}) {
  const { t } = useTranslation()
  const creditedBy = doc.credited_by ?? []
  return (
    <>
      {doc.corrected_doc_no ? (
        <p className='flex min-h-11 flex-wrap items-center gap-x-1 text-sm'>
          <span className='text-muted-foreground'>{t('legacyHistory.corrects')}</span>
          {doc.corrected_document ? (
            <DocumentLink link={doc.corrected_document} onOpen={onOpen} />
          ) : (
            <span className='break-all'>{doc.corrected_doc_no}</span>
          )}
        </p>
      ) : null}
      {creditedBy.length > 0 ? (
        <p className='flex min-h-11 flex-wrap items-center gap-x-1 text-sm'>
          <span className='text-muted-foreground'>{t('legacyHistory.creditedBy')}</span>
          {creditedBy.map((link) => (
            <DocumentLink key={link.id} link={link} onOpen={onOpen} />
          ))}
        </p>
      ) : null}
    </>
  )
}
