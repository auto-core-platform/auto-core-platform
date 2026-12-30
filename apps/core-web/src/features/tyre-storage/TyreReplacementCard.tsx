import { useTranslation } from 'react-i18next'
import type { TyreSet } from '@/api/tyre-storage'
import { tyreSetFindings } from './tyre-outbound-warning'
import { TyreOutboundWarningNotice } from './TyreOutboundWarningNotice'

/** Set page hint, so a finding seen at Einlagern leaves half a year for a quote. */
export function TyreReplacementCard({ tyreSet }: { tyreSet: TyreSet }) {
  const { t } = useTranslation('inventory')
  if (tyreSet.status === 'DISPOSED') return null
  return (
    <div className="no-print">
      <TyreOutboundWarningNotice warning={tyreSetFindings(tyreSet)} title={t('tyreStorage.replacement.title')} />
    </div>
  )
}
