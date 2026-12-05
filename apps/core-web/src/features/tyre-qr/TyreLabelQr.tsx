import { useMemo } from 'react'
import QRCode from 'qrcode'
import { useTranslation } from 'react-i18next'

import { tyreSetLabelCode, tyreSetLabelUrl } from './tyre-label'

const QUIET_ZONE = 2

/** One `M x y h1 v1 h-1 z` square per dark module, in a viewBox with a quiet zone. */
function modulesPath(text: string): { path: string; size: number } {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' })
  const count = modules.size
  let path = ''
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (modules.get(row, col)) path += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`
    }
  }
  return { path, size: count + QUIET_ZONE * 2 }
}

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
  const { path, size } = useMemo(() => modulesPath(url), [url])

  return (
    <div className="mt-2 flex flex-col items-center gap-1" data-testid="tyre-label-qr">
      <svg
        role="img"
        aria-label={t('tyreStorage.printTag.qrAlt')}
        viewBox={`0 0 ${size} ${size}`}
        shapeRendering="crispEdges"
        className="h-40 w-40"
        data-qr-url={url}
      >
        <rect width={size} height={size} fill="#fff" />
        <path d={path} fill="#000" />
      </svg>
      <p className="font-mono text-2xl font-bold tracking-widest" data-testid="tyre-label-code">
        {tyreSetLabelCode(tyreSetId)}
      </p>
    </div>
  )
}
