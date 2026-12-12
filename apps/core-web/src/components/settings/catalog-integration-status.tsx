import * as React from 'react'
import { useTranslation } from 'react-i18next'

import {
  useTestCatalogProviderConnection,
  type CatalogProviderTestResult,
} from '@/api/useCatalogProviderSettings'
import { IntegrationStatus } from '@/components/settings/integration-status'
import {
  catalogOverallKind,
  TEST_REQUEST_FAILED_CODE,
  useIntegrationText,
} from '@/components/settings/integration-status-model'

/** Status and "Test connection" for the saved catalog adapters. */
export function CatalogIntegrationStatus({
  identityConfigured,
  hasUnsavedChanges,
}: {
  identityConfigured: boolean
  hasUnsavedChanges: boolean
}) {
  const { t } = useTranslation('settings')
  const text = useIntegrationText()
  const testMutation = useTestCatalogProviderConnection()
  const [result, setResult] = React.useState<CatalogProviderTestResult | null>(null)
  const [requestFailed, setRequestFailed] = React.useState(false)

  const runTest = async () => {
    setRequestFailed(false)
    try {
      setResult(await testMutation.mutateAsync())
    } catch {
      setResult(null)
      setRequestFailed(true)
    }
  }

  const lines = requestFailed
    ? [{ key: 'request', kind: 'error' as const, text: text.resultText(TEST_REQUEST_FAILED_CODE) }]
    : text.catalogTestLines(result)

  return (
    <IntegrationStatus
      kind={requestFailed ? 'error' : catalogOverallKind(result, identityConfigured)}
      lines={hasUnsavedChanges ? [...lines, { key: 'unsaved', kind: 'configured', text: text.saveFirst }] : lines}
      dependentHint={identityConfigured ? null : t('vehicleData.catalog.dependentIdentity')}
      testing={testMutation.isPending}
      testDisabled={hasUnsavedChanges}
      onTest={() => void runTest()}
    />
  )
}
