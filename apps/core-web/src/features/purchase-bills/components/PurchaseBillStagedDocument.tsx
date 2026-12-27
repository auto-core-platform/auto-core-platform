import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { BillDocumentPicker } from './BillDocumentPicker'

type Props = {
  pages: File[]
  onChange: (pages: File[]) => void
  onBusyChange?: (busy: boolean) => void
}

/** New-bill form: the original document is chosen now and uploaded once the draft exists. */
export function PurchaseBillStagedDocument({ pages, onChange, onBusyChange }: Props) {
  const { t } = useTranslation('finance')

  return (
    <section className="bg-card rounded-lg border p-4 space-y-4" aria-label={t('purchaseBills.document.title')}>
      <div className="flex items-center gap-1">
        <h2 className="text-lg font-semibold">{t('purchaseBills.document.title')}</h2>
        <InfoHint label={t('purchaseBills.document.hintLabel')}>{t('purchaseBills.document.retention')}</InfoHint>
      </div>
      <BillDocumentPicker pages={pages} onPagesChange={onChange} onBusyChange={onBusyChange} />
    </section>
  )
}
