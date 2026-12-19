import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAutosignMutation, useAutosignConnections, type AutosignConnection, type AutosignFailedRequest, type AutosignRetryResult, type AutosignTestResult } from '@/api/autosign-connections'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { createAutosignPageActions, type AutosignConnectionContext } from '@/features/actions/autosign-connection-actions'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { getErrorMessage } from '@/lib/error-utils'
import { AutosignConnectionCard } from './AutosignConnectionCard'
import { AutosignCreateDialog } from './AutosignCreateDialog'
import { AutosignKeyDialog } from './AutosignKeyDialog'
import { AutosignSetupDialog } from './AutosignSetupDialog'
import { PrivacyDeclarationSection } from './privacy/PrivacyDeclarationSection'

/** Settings → autosign (AUT-2729): one connection per legal entity; the key is write-only. */
export function AutosignSettingsTab() {
  const { t } = useTranslation('settings')
  const access = useActionAccess()
  const { data, error, isLoading, refetch } = useAutosignConnections()
  const mutation = useAutosignMutation<AutosignConnection | AutosignTestResult | AutosignRetryResult>(t('autosign.toast.actionFailed'))
  const [createOpen, setCreateOpen] = React.useState(false)
  const [keyTarget, setKeyTarget] = React.useState<AutosignConnection | null>(null)
  const [setupTarget, setSetupTarget] = React.useState<AutosignConnection | null>(null)
  const [results, setResults] = React.useState<Record<string, AutosignTestResult>>({})
  const connections = data?.data ?? []
  const connectionEntities = connections.filter((c) => c.retiredAt === null).map((c) => ({ id: c.legalEntityId, name: c.legalEntityName }))
  const openCreate = React.useCallback(() => setCreateOpen(true), [])
  useActionParamOpen(ids.autosignConnectionCreate, openCreate)

  const run = React.useCallback(
    async (action: Parameters<typeof mutation.mutateAsync>[0], success?: string) => {
      try {
        const result = await mutation.mutateAsync(action)
        if (success) toast.success(success)
        return result
      } catch (mutationError) {
        toast.error(getErrorMessage(mutationError, t('autosign.toast.actionFailed')))
        return null
      }
    },
    [mutation, t],
  )

  const context: AutosignConnectionContext = {
    test: (connection) => {
      void run({ kind: 'test', id: connection.id }).then((result) => {
        if (result) setResults((prev) => ({ ...prev, [connection.id]: result as AutosignTestResult }))
      })
    },
    confirmAvv: (connection) => void run({ kind: 'update', id: connection.id, payload: { confirmAvv: true } }, t('autosign.toast.avvConfirmed')),
    setEnabled: (connection, enabled) => void run({ kind: 'update', id: connection.id, payload: { enabled } }, t(enabled ? 'autosign.toast.enabled' : 'autosign.toast.disabled')),
    replaceKey: setKeyTarget,
    retire: (connection) => void run({ kind: 'update', id: connection.id, payload: { retire: true } }, t('autosign.toast.retired')),
  }

  const retryFailed = (connection: AutosignConnection, request: AutosignFailedRequest) =>
    void run({ kind: 'retry', id: connection.id, requestId: request.id, idempotencyKey: crypto.randomUUID() }, t('autosign.toast.retried'))

  return (
    <div className='space-y-6'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex items-center gap-2'>
          <SettingsSectionHeading title={t('autosign.heading')} />
          <InfoHint label={t('autosign.infoLabel')}>
            <p>{t('autosign.infoAvv')}</p>
            <p className='mt-2'>{t('autosign.infoApiUser')}</p>
            <p className='mt-2'>{t('autosign.infoRecommended')}</p>
          </InfoHint>
        </div>
        <RegistryActionByIdButton definitions={createAutosignPageActions(t)} actionId={ids.autosignConnectionCreate} record={{}} runContext={{ openCreate }} access={access} variant='default' showIcon={false} className='min-h-11' />
      </div>

      {error ? (
        <div role='alert' className='flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm'>
          <span className='text-destructive'>{getErrorMessage(error, t('autosign.loadFailed'))}</span>
          <Button variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => void refetch()}>{t('autosign.retry')}</Button>
        </div>
      ) : null}
      {!isLoading && !error && connections.length === 0 ? <p className='text-sm text-muted-foreground'>{t('autosign.emptyState')}</p> : null}
      {connections.map((connection) => (
        <AutosignConnectionCard key={connection.id} connection={connection} access={access} context={context} onOpenSetup={setSetupTarget} onRetryFailed={retryFailed} testResult={results[connection.id]} busy={mutation.isPending} />
      ))}

      <AutosignCreateDialog open={createOpen} onOpenChange={setCreateOpen} connections={connections} />
      <AutosignKeyDialog connection={keyTarget} onClose={() => setKeyTarget(null)} />
      <AutosignSetupDialog connection={setupTarget} onClose={() => setSetupTarget(null)} />
      <PrivacyDeclarationSection connectionEntities={connectionEntities} />
    </div>
  )
}
