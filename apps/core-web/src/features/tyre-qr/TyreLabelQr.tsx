import { useTranslation } from 'react-i18next'

import { QrCode } from '@/components/QrCode'
import { tyreSetLabelCode, tyreSetLabelUrl } from './tyre-label'

type TyreLabelQrProps = {
  tyreSetId: string
  /** Tenant flag `tyreQrScanEnabled`; off renders nothing. */
  enabled: boolean
  origin?: string
}

/** Client-side QR of the set URL (vector, prints crisp) with the 8-character code below it. */
export function TyreLabelQr({ tyreSetId, enabled, origin = window.location.origin }: TyreLabelQrProps) {
  if (!enabled) return null
  return <TyreLabelQrImage tyreSetId={tyreSetId} origin={origin} />
}

function TyreLabelQrImage({ tyreSetId, origin }: { tyreSetId: string; origin: string }) {
  const { t } = useTranslation('inventory')
  const url = tyreSetLabelUrl(origin, tyreSetId)

  return (
    <div className="mt-2 flex flex-col items-center gap-1" data-testid="tyre-label-qr">
      <QrCode value={url} label={t('tyreStorage.printTag.qrAlt')} quietZone={2} className="h-40 w-40" />
      <p className="font-mono text-2xl font-bold tracking-widest" data-testid="tyre-label-code">
        {tyreSetLabelCode(tyreSetId)}
      </p>
    </div>
  )
}
