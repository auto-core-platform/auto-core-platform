import { useTranslation } from 'react-i18next'
import { FileUp } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { PURCHASE_DOCUMENT_ACCEPT, validatePurchaseDocumentFile } from '../document-file'

type Props = {
  file: File | null
  onChange: (file: File | null) => void
}

/** New-bill form: the original document is chosen now and uploaded once the draft exists. */
export function PurchaseBillStagedDocument({ file, onChange }: Props) {
  const { t } = useTranslation('finance')

  const choose = (picked: File | undefined) => {
    if (!picked) return
    const problem = validatePurchaseDocumentFile({ type: picked.type, size: picked.size, name: picked.name })
    if (problem) {
      toast.error(problem === 'tooLarge' ? t('purchaseBills.document.toast.tooLarge') : t('purchaseBills.document.toast.invalidType'))
      return
    }
    onChange(picked)
  }

  return (
    <section className="bg-card rounded-lg border p-4 space-y-4" aria-label={t('purchaseBills.document.title')}>
      <div className="flex items-center gap-1">
        <h2 className="text-lg font-semibold">{t('purchaseBills.document.title')}</h2>
        <InfoHint label={t('purchaseBills.document.hintLabel')}>{t('purchaseBills.document.retention')}</InfoHint>
      </div>
      <div className="flex flex-col items-center gap-2 rounded-md border border-dashed p-4 text-center text-sm">
        {!file && <p className="text-muted-foreground">{t('purchaseBills.document.dropTitle')}</p>}
        {file && (
          <p className="min-w-0 max-w-full truncate" title={file.name}>
            {file.name}
          </p>
        )}
        <Button variant="outline" className="min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring" asChild>
          <label className="cursor-pointer">
            <FileUp className="mr-2 h-4 w-4" />
            {file ? t('purchaseBills.document.replace') : t('purchaseBills.document.choose')}
            <input
              type="file"
              accept={PURCHASE_DOCUMENT_ACCEPT}
              className="sr-only"
              data-testid="purchase-bill-document-input"
              onChange={(event) => {
                choose(event.target.files?.[0])
                event.target.value = ''
              }}
            />
          </label>
        </Button>
      </div>
    </section>
  )
}
