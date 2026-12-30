import { lazy, Suspense, useState } from 'react'

import { shouldShowIosInstallHint } from '@/pwa/ios-install-hint'

const IosInstallHint = lazy(() => import('./IosInstallHint').then((m) => ({ default: m.IosInstallHint })))

/** Loads the hint only on the one visit that shows it. */
export function IosInstallHintGate() {
  const [show] = useState(shouldShowIosInstallHint)
  return show ? (
    <Suspense fallback={null}>
      <IosInstallHint />
    </Suspense>
  ) : null
}
