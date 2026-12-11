import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type {
  CatalogAdapterSlot,
  CatalogProviderTestResult,
  IntegrationTestStatus,
} from '@/api/useCatalogProviderSettings'
import type { IntegrationStatusKind, IntegrationStatusLine } from '@/components/settings/integration-status'

export const test_request_failed_CODE = 'test_request_failed'

export function statusToKind(status: IntegrationTestStatus): IntegrationStatusKind {
  if (status === 'ok') return 'connected'
  return status === 'error' ? 'error' : 'notConfigured'
}

/** Worst result wins; with no test yet, fall back to the saved setup. */
export function catalogOverallKind(
  result: CatalogProviderTestResult | null,
  identityConfigured: boolean,
): IntegrationStatusKind {
  if (!result) return identityConfigured ? 'configured' : 'notConfigured'
  if (result.checks.some((check) => check.status === 'error')) return 'error'
  if (result.checks.some((check) => check.status === 'not_configured')) return 'notConfigured'
  return 'connected'
}

/** Plain-language texts for test outcomes (DE/EN via the settings namespace). */
export function useIntegrationText() {
  const { t } = useTranslation('settings')

  return React.useMemo(() => {
    const resultText = (code: string): string => {
      switch (code) {
        case 'ok':
          return t('integration.result.ok')
        case 'not_configured':
          return t('integration.result.not_configured')
        case 'adapter_unknown':
          return t('integration.result.adapter_unknown')
        case 'credential_invalid':
          return t('integration.result.credential_invalid')
        case 'project_id_missing':
          return t('integration.result.project_id_missing')
        case 'provider_rejected':
          return t('integration.result.provider_rejected')
        default:
          return t('integration.result.test_request_failed')
      }
    }

    const slotLabel = (slot: CatalogAdapterSlot): string => {
      if (slot === 'identity') return t('vehicleData.catalog.identityAdapter')
      if (slot === 'partsAftermarket') return t('vehicleData.catalog.partsAdapter')
      return t('vehicleData.catalog.laborAdapter')
    }

    const catalogTestLines = (result: CatalogProviderTestResult | null): IntegrationStatusLine[] =>
      (result?.checks ?? []).map((check) => ({
        key: check.slot,
        label: slotLabel(check.slot),
        kind: statusToKind(check.status),
        text: resultText(check.code),
      }))

    return { resultText, catalogTestLines, saveFirst: t('integration.saveFirst') }
  }, [t])
}
