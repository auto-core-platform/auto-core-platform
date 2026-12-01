import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { useCustomerCommunicationHistory, useCustomerCommunicationPreferences } from '@/api/customer-consent'
import { useCustomerConsentActions } from './useCustomerConsentActions'
import { CardSkeleton } from '@/components/ui/skeleton-presets'
import { useConsentControllerSelection } from './customer-consent-controller'
import {
  ConsentControllerSelect,
  ConsentGrantDialog,
  ConsentHistoryCard,
  ConsentPreferencesContent,
  ConsentRevokeDialog,
} from './customer-consent-parts'

type CustomerConsentPanelProps = {
  customerId: string
  contactEmail?: string | null
  existingControllerLegalEntityIds?: string[]
}

export function CustomerConsentPanel({
  customerId,
  contactEmail,
  existingControllerLegalEntityIds,
}: CustomerConsentPanelProps) {
  const { t } = useTranslation('customers')
  const { t: tCommon } = useTranslation('common')
  const [namespaceReady, setNamespaceReady] = useState(false)
  useEffect(() => {
    void ensureNamespaceLoaded('customers').then(() => setNamespaceReady(true))
  }, [])

  const {
    controllerLegalEntityId,
    showSelector,
    options,
    sitesResolved,
    setSelectedLegalEntityId,
  } = useConsentControllerSelection(existingControllerLegalEntityIds)
  const queriesEnabled = sitesResolved

  const {
    data: preferences,
    isLoading: prefsLoading,
    isError: prefsIsError,
    error: prefsError,
    refetch: refetchPrefs,
  } = useCustomerCommunicationPreferences(customerId, controllerLegalEntityId, queriesEnabled)
  const {
    data: history,
    isLoading: historyLoading,
    isError: historyIsError,
    error: historyError,
    refetch: refetchHistory,
  } = useCustomerCommunicationHistory(customerId, controllerLegalEntityId, queriesEnabled)
  const {
    grantOpen,
    setGrantOpen,
    revokeOpen,
    setRevokeOpen,
    purpose,
    setPurpose,
    textVersion,
    setTextVersion,
    textSnapshot,
    setTextSnapshot,
    isPending,
    submitGrant,
    submitRevoke,
  } = useCustomerConsentActions(customerId, contactEmail, preferences)

  if (!namespaceReady || !sitesResolved || prefsLoading) {
    return (
      <div role='status' aria-busy='true'>
        <span className='sr-only'>{tCommon('shell.loading')}</span>
        <CardSkeleton lines={2} />
      </div>
    )
  }

  return (
    <div className='space-y-6'>
      <Card>
        <CardHeader>
          <CardTitle>{t('consent.title')}</CardTitle>
          <p className='text-sm text-muted-foreground'>{t('consent.description')}</p>
          {showSelector ? (
            <div className='pt-2'>
              <ConsentControllerSelect
                value={controllerLegalEntityId}
                options={options}
                onValueChange={setSelectedLegalEntityId}
              />
            </div>
          ) : null}
          {!showSelector && preferences?.controller_legal_entity_name ? (
            <p className='text-sm font-medium'>
              {t('consent.controller')}: {preferences.controller_legal_entity_name}
            </p>
          ) : null}
        </CardHeader>
        <CardContent className='space-y-4'>
          <ConsentPreferencesContent
            preferences={preferences}
            isError={prefsIsError}
            error={prefsError}
            onRetry={() => void refetchPrefs()}
            actions={
              <div className='flex flex-wrap gap-2 justify-end'>
                <Button
                  type='button'
                  variant='outline'
                  disabled={isPending || !preferences}
                  onClick={() => setGrantOpen(true)}
                >
                  {t('consent.recordGrant')}
                </Button>
                <Button
                  type='button'
                  variant='secondary'
                  disabled={isPending || !preferences}
                  onClick={() => setRevokeOpen(true)}
                >
                  {t('consent.recordRevoke')}
                </Button>
              </div>
            }
          />
        </CardContent>
      </Card>

      <ConsentHistoryCard
        history={history}
        loading={historyLoading}
        isError={historyIsError}
        error={historyError}
        onRetry={() => void refetchHistory()}
      />

      <ConsentGrantDialog
        open={grantOpen}
        onOpenChange={setGrantOpen}
        purpose={purpose}
        onPurposeChange={setPurpose}
        textVersion={textVersion}
        onTextVersionChange={setTextVersion}
        textSnapshot={textSnapshot}
        onTextSnapshotChange={setTextSnapshot}
        pending={isPending}
        onConfirm={() => void submitGrant()}
      />

      <ConsentRevokeDialog
        open={revokeOpen}
        onOpenChange={setRevokeOpen}
        purpose={purpose}
        onPurposeChange={setPurpose}
        pending={isPending}
        onConfirm={() => void submitRevoke()}
      />
    </div>
  )
}
