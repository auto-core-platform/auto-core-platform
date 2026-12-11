import * as React from 'react'
import { useTranslation } from 'react-i18next'

import {
  useTestVoiceTranslationConnection,
  type VoiceTranslationTestResult,
} from '@/api/voice-translation'
import { IntegrationStatus, type IntegrationStatusKind } from '@/components/settings/integration-status'
import {
  statusToKind,
  test_request_failed_CODE,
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
  hasUnsavedCredential,
}: {
  hasCredential: boolean
  hasUnsavedCredential: boolean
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

  const code = failed ? test_request_failed_CODE : result?.code
  const lines = [
    ...(code
      ? [{ key: 'result', kind: failed || !result ? ('error' as const) : statusToKind(result.status), text: text.resultText(code) }]
      : []),
    ...(hasUnsavedCredential
      ? [{ key: 'unsaved', kind: 'configured' as const, text: text.saveFirst }]
      : []),
  ]

  return (
    <IntegrationStatus
      kind={voiceStatusKind(result, failed, hasCredential)}
      lines={lines}
      dependentHint={hasCredential ? null : t('voiceTranslation.dependentFeatures')}
      testing={testMutation.isPending}
      testDisabled={hasUnsavedCredential}
      onTest={() => void runTest()}
    />
  )
}
