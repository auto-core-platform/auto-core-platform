import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { Access } from '@/access/access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createWorkshopScanLabelAction } from '@/features/actions/workshop-command-actions'
import { openTyreLabelScanner } from './tyre-label-scan-store'
import { useTyreQrScanEnabled } from './use-tyre-qr-scan-enabled'

const RECORD = {}
const CONTEXT = { openScanner: () => openTyreLabelScanner() }

/** Registry button that opens the scanner sheet; absent with the tenant flag off. */
export function TyreLabelScanButton({ access }: { access: Access }) {
  const { t } = useTranslation('inventory')
  const enabled = useTyreQrScanEnabled()
  const action = useMemo(() => createWorkshopScanLabelAction(t), [t])
  if (!enabled) return null
  return (
    <RegistryActionButton
      action={action}
      record={RECORD}
      runContext={CONTEXT}
      access={access}
      variant="outline"
      size="lg"
      className="min-h-11"
    />
  )
}
