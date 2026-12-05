import { lazy, Suspense } from 'react'

import { closeTyreLabelScanner, useTyreLabelScanRequest } from './tyre-label-scan-store'
import { useTyreQrScanEnabled } from './use-tyre-qr-scan-enabled'

const TyreLabelScannerSheet = lazy(() => import('./TyreLabelScannerSheet'))

/** Mounted once per shell. Renders nothing (and loads nothing) until a scan is requested and the flag is on. */
export function TyreLabelScanHost() {
  const enabled = useTyreQrScanEnabled()
  const request = useTyreLabelScanRequest()
  if (!enabled || !request.open) return null
  return (
    <Suspense fallback={null}>
      <TyreLabelScannerSheet initialCode={request.code} onClose={closeTyreLabelScanner} />
    </Suspense>
  )
}
