import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { downloadTradeInValueFile, type TradeInRevaluation } from '@/api/vehicle-sale-trade-in-value'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'

/** The stored photos and the signature of one revaluation; downloading changes nothing. */
export function TradeInFileButtons({ saleId, revaluation }: { saleId: string; revaluation: TradeInRevaluation }) {
  const { t } = useTranslation('vehicleStock')
  const files = [
    ...Array.from({ length: revaluation.photo_count }, (_, index) => ({
      file: String(index),
      label: t('tradeInValue.photo', { number: index + 1 }),
    })),
    ...(revaluation.signed ? [{ file: 'signature', label: t('tradeInValue.signatureFile') }] : []),
  ]
  if (files.length === 0) return null

  const open = (file: string, label: string) => {
    downloadTradeInValueFile(saleId, revaluation.id, file, label).catch((error) =>
      toast.error(getErrorMessage(error, t('tradeInValue.downloadFailed'))),
    )
  }

  return (
    <div className="flex flex-wrap gap-2">
      {files.map(({ file, label }) => (
        <Button
          key={file}
          data-action-exempt="ui-state"
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() => open(file, label)}
        >
          {label}
        </Button>
      ))}
    </div>
  )
}
