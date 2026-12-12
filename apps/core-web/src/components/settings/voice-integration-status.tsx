import * as React from 'react'
import { useTranslation } from 'react-i18next'

import {
  useTestVoiceTranslationConnection,
  type VoiceTranslationTestResult,
} from '@/api/voice-translation'
import { IntegrationStatus, type IntegrationStatusKind } from '@/components/settings/integration-status'
import {
  statusToKind,
  TEST_REQUEST_FAILED_CODE,
  useIntegrationText,
} from '@/components/settings/integration-status-model'

function voiceStatusKind(
  result: VoiceTranslationTestResult | null,
  failed: boolean,
  hasCredential: boolean,
): IntegrationStatusKind {
  if (failed) return 'error'
  if (result) return statusToKind(result.status)
  return hasCredential ? 'configured' : 'notConfigured'
}

/** Status and "Test connection" for the saved Google voice translation credential. */
export function VoiceIntegrationStatus({
  hasCredential,
  hasUnsavedChanges,
}: {
  hasCredential: boolean
  hasUnsavedChanges: boolean
}) {
  const { t } = useTranslation('settings')
  const text = useIntegrationText()
  const testMutation = useTestVoiceTranslationConnection()
  const [result, setResult] = React.useState<VoiceTranslationTestResult | null>(null)
  const [failed, setFailed] = React.useState(false)

  const runTest = async () => {
    setFailed(false)
    try {
      setResult(await testMutation.mutateAsync())
    } catch {
      setResult(null)
      setFailed(true)
    }
  }

  const code = failed ? TEST_REQUEST_FAILED_CODE : result?.status === 'error' ? result.code : undefined
  const lines = [
    ...(code
      ? [{ key: 'result', kind: 'error' as const, text: text.resultText(code) }]
      : []),
    ...(hasUnsavedChanges
      ? [{ key: 'unsaved', kind: 'configured' as const, text: text.saveFirst }]
      : []),
  ]

  return (
    <IntegrationStatus
      kind={voiceStatusKind(result, failed, hasCredential)}
      lines={lines}
      dependentHint={hasCredential ? null : t('voiceTranslation.dependentFeatures')}
      testing={testMutation.isPending}
      testDisabled={hasUnsavedChanges}
      onTest={() => void runTest()}
    />
  )
}
