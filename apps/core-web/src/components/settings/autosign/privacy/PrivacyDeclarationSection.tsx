import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  PRIVACY_CUSTOMER_TYPES,
  usePrivacyMutation,
  usePrivacyTemplates,
  type PrivacyAction,
  type PrivacyCustomerType,
  type PrivacyTemplate,
  type PrivacyVersion,
} from '@/api/privacy-declaration-templates'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { createAutosignPrivacyPageActions, type PrivacyVersionContext } from '@/features/actions/autosign-privacy-actions'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { getErrorMessage } from '@/lib/error-utils'
import { PrivacyManifestDialog } from './PrivacyManifestDialog'
import { PrivacyUploadDialog } from './PrivacyUploadDialog'
import { PrivacyVersionCard } from './PrivacyVersionCard'

type Entity = { id: string; name: string }

/** Legal entities that have a connection or already a template, once each. */
function collectEntities(fromConnections: readonly Entity[], templates: readonly PrivacyTemplate[]): Entity[] {
  const byId = new Map<string, string>(fromConnections.map((entity) => [entity.id, entity.name]))
  templates.forEach((template) => byId.set(template.legalEntityId, template.legalEntityName))
  return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
}

function TemplateBlock({ template, customerType, children }: { template: PrivacyTemplate | undefined; customerType: PrivacyCustomerType; children: React.ReactNode }) {
  const { t } = useTranslation('settings')
  return (
    <div className='space-y-3'>
      <h5 className='text-sm font-medium'>{t(`autosign.privacy.customerTypes.${customerType}`)}</h5>
      {template && template.versions.length > 0 ? <ul className='space-y-3'>{children}</ul> : <p className='text-sm text-muted-foreground'>{t('autosign.privacy.emptyType')}</p>}
    </div>
  )
}

type Props = { connectionEntities: readonly Entity[] }

/** Settings → autosign → Datenschutzerklärung (AUT-2732): versioned PDF per legal entity and customer type. */
export function PrivacyDeclarationSection({ connectionEntities }: Props) {
  const { t } = useTranslation('settings')
  const access = useActionAccess()
  const { data, error, isLoading, refetch } = usePrivacyTemplates()
  const mutation = usePrivacyMutation(t('autosign.privacy.toast.failed'))
  const [uploadOpen, setUploadOpen] = React.useState(false)
  const [manifestTarget, setManifestTarget] = React.useState<PrivacyVersion | null>(null)
  const templates = data?.data ?? []
  const entities = collectEntities(connectionEntities, templates)
  const openUpload = React.useCallback(() => setUploadOpen(true), [])
  useActionParamOpen(ids.autosignPrivacyUpload, openUpload)

  const run = React.useCallback(
    async (action: PrivacyAction, success: string) => {
      try {
        await mutation.mutateAsync(action)
        toast.success(success)
      } catch (mutationError) {
        toast.error(getErrorMessage(mutationError, t('autosign.privacy.toast.failed')))
      }
    },
    [mutation, t],
  )

  const context: PrivacyVersionContext = {
    validate: (version) => void run({ kind: 'validate', id: version.id }, t('autosign.privacy.toast.checked')),
    editManifest: setManifestTarget,
    publish: (version) => void run({ kind: 'publish', id: version.id }, t('autosign.privacy.toast.published')),
    retire: (version) => void run({ kind: 'retire', id: version.id }, t('autosign.privacy.toast.retired')),
  }

  return (
    <section className='space-y-4 border-t pt-6' aria-label={t('autosign.privacy.heading')}>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex items-center gap-2'>
          <SettingsSectionHeading title={t('autosign.privacy.heading')} />
          <InfoHint label={t('autosign.privacy.infoLabel')}>
            <p>{t('autosign.privacy.infoImmutable')}</p>
            <p className='mt-2'>{t('autosign.privacy.infoConsent')}</p>
            <p className='mt-2'>{t('autosign.privacy.infoControl')}</p>
          </InfoHint>
        </div>
        <RegistryActionByIdButton definitions={createAutosignPrivacyPageActions(t)} actionId={ids.autosignPrivacyUpload} record={{}} runContext={{ openUpload }} access={access} variant='default' showIcon={false} className='min-h-11' />
      </div>
      {error ? (
        <div role='alert' className='flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm'>
          <span className='text-destructive'>{getErrorMessage(error, t('autosign.privacy.loadFailed'))}</span>
          <Button variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => void refetch()}>{t('autosign.retry')}</Button>
        </div>
      ) : null}
      {!isLoading && !error && entities.length === 0 ? <p className='text-sm text-muted-foreground'>{t('autosign.privacy.emptyState')}</p> : null}
      {entities.map((entity) => (
        <div key={entity.id} className='space-y-4 rounded-lg border bg-card p-4 sm:p-6'>
          <h4 className='break-words font-medium'>{entity.name}</h4>
          {PRIVACY_CUSTOMER_TYPES.map((customerType) => {
            const template = templates.find((row) => row.legalEntityId === entity.id && row.customerType === customerType)
            return (
              <TemplateBlock key={customerType} template={template} customerType={customerType}>
                {template?.versions.map((version) => <PrivacyVersionCard key={version.id} version={version} access={access} context={context} busy={mutation.isPending} />)}
              </TemplateBlock>
            )
          })}
        </div>
      ))}
      <PrivacyUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} entities={entities} />
      <PrivacyManifestDialog version={manifestTarget} onClose={() => setManifestTarget(null)} />
    </section>
  )
}
