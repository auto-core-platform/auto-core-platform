import { useTranslation } from 'react-i18next'

import type { PrivacyControllerState } from '@/api/customer-privacy-declarations'
import { formatDateTime } from '@/lib/format'
import { translateEnumWithGenericFallback } from '@/lib/i18n'
import type { ConsentPreferenceRow } from '../consent-preferences-matrix'
import { signatureSources } from './privacy-declaration-view'
import { PrivacyEvidenceButton } from './PrivacyEvidenceButton'

/**
 * Under the consent matrix: which choices come from a signed declaration ("Unterschrift (autosign)"), with the link
 * to its proof. A choice from another source (profile, unsubscribe) is not listed here.
 */
export function ConsentSourceNote({
  customerId,
  rows,
  state,
}: {
  customerId: string
  rows: readonly ConsentPreferenceRow[]
  state: PrivacyControllerState | undefined
}) {
  const { t } = useTranslation('customers')
  useTranslation('enums')
  const requestIds = signatureSources(rows)
  if (requestIds.length === 0) return null
  return (
    <ul className='space-y-1 text-sm' data-testid='consent-signature-sources'>
      {requestIds.map((requestId) => {
        const purposes = [
          ...new Set(
            rows
              .filter((row) => row.signature_request_id === requestId && row.source === 'SIGNATURE')
              .map((row) => translateEnumWithGenericFallback('consentPurpose', row.purpose)),
          ),
        ]
        const receipt = state?.receipts.find((candidate) => candidate.signatureRequestId === requestId)
        return (
          <li key={requestId} className='flex flex-wrap items-center gap-x-2'>
            <span>
              {t('privacy.source.line', {
                source: t('privacy.source.signature'),
                date: receipt ? formatDateTime(receipt.suppliedAt) : '—',
                purposes: purposes.join(', '),
              })}
            </span>
            {state ? <PrivacyEvidenceButton customerId={customerId} state={state} requestId={requestId} /> : null}
          </li>
        )
      })}
    </ul>
  )
}
