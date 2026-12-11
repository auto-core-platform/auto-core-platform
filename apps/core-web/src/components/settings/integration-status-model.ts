import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type {
  CatalogAdapterSlot,
  CatalogProviderTestResult,
  IntegrationTestStatus,
} from '@/api/useCatalogProviderSettings'
import type { IntegrationStatusKind, IntegrationStatusLine } from '@/components/settings/integration-status'

export const TEST_REQUEST_FAILED_CODE = 'TEST_REQUEST_FAILED'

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
        case 'OK':
          return t('integration.result.OK')
        case 'NOT_CONFIGURED':
          return t('integration.result.NOT_CONFIGURED')
        case 'ADAPTER_UNKNOWN':
          return t('integration.result.ADAPTER_UNKNOWN')
        case 'CREDENTIAL_INVALID':
          return t('integration.result.CREDENTIAL_INVALID')
        case 'PROJECT_ID_MISSING':
          return t('integration.result.PROJECT_ID_MISSING')
        case 'PROVIDER_REJECTED':
          return t('integration.result.PROVIDER_REJECTED')
        default:
          return t('integration.result.TEST_REQUEST_FAILED')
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
