import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { ACTION_DIALOG_SEARCH_PARAM, useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { canManageCustomerConsent } from '@/features/actions/action-role-predicates'
import { createCustomerPageActions } from '@/features/actions/customer-vehicle-page-actions'
import { useLocation } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { useCustomerCommunicationHistory, useCustomerCommunicationPreferences } from '@/api/customer-consent'
import { usePrivacyDeclarations, usePrivacySignatureOptionsByController } from '@/api/customer-privacy-declarations'
import { ConsentSourceNote } from './privacy/ConsentSourceNote'
import { CustomerPrivacyCards } from './privacy/CustomerPrivacyCard'
import { useCustomerConsentActions } from './useCustomerConsentActions'
import { CardSkeleton } from '@/components/ui/skeleton-presets'
import { useConsentControllerSelection } from './customer-consent-controller'
import {
  ConsentControllerSelect,
  ConsentGrantDialog,
  ConsentHistoryCard,
  ConsentPreferencesContent,
  ConsentRevokeDialog,
  MARKETING_PURPOSES,
} from './customer-consent-parts'

type CustomerConsentPanelProps = {
  customerId: string
  contactEmail?: string | null
  existingControllerLegalEntityIds?: string[]
}

function useConsentDialogAction(
  ready: boolean,
  disabled: boolean,
  setGrantOpen: (open: boolean) => void,
  setRevokeOpen: (open: boolean) => void,
) {
  const access = useAccess()
  const location = useLocation()
  useActionParamOpen(ready ? [ENTITY_ACTION_IDS.customerGrantConsent, ENTITY_ACTION_IDS.customerRevokeConsent] : [], () => {
    if (disabled || !canManageCustomerConsent(access)) return
    const action = new URLSearchParams(location.search).get(ACTION_DIALOG_SEARCH_PARAM)
    if (action === ENTITY_ACTION_IDS.customerGrantConsent) setGrantOpen(true)
    if (action === ENTITY_ACTION_IDS.customerRevokeConsent) setRevokeOpen(true)
  })
}

function ConsentRecordButtons({ customerId, disabled }: { customerId: string; disabled: boolean }) {
  const { t } = useTranslation('customers')
  const actions = createCustomerPageActions(t)
  const access = useAccess()
  const actionNavigation = useRecordActionNavigation()
  return (
    <div className='flex flex-wrap gap-2 justify-end'>
      <RegistryActionButton
        action={actions.grant}
        record={{ id: customerId }}
        runContext={actionNavigation}
        access={access}
        disabled={disabled}
      />
      <RegistryActionButton
        variant='secondary'
        action={actions.revoke}
        record={{ id: customerId }}
        runContext={actionNavigation}
        access={access}
        disabled={disabled}
      />
    </div>
  )
}

function ConsentPanelHeader({
  controller,
  controllerName,
}: {
  controller: ReturnType<typeof useConsentControllerSelection>
  controllerName: string | null | undefined
}) {
  const { t } = useTranslation('customers')
  const { controllerLegalEntityId, options, setSelectedLegalEntityId, showSelector } = controller
  return (
    <CardHeader>
      <CardTitle>{t('consent.title')}</CardTitle>
      {showSelector ? (
        <div className='pt-2'>
          <ConsentControllerSelect
            value={controllerLegalEntityId}
            options={options}
            onValueChange={setSelectedLegalEntityId}
          />
        </div>
      ) : null}
      {!showSelector && options.length > 1 && controllerName ? (
        <p className='text-sm font-medium'>
          {t('consent.controller')}: {controllerName}
        </p>
      ) : null}
    </CardHeader>
  )
}

export function CustomerConsentPanel({
  customerId,
  contactEmail,
  existingControllerLegalEntityIds,
}: CustomerConsentPanelProps) {
  const { t: tCommon } = useTranslation('common')
  const [namespaceReady, setNamespaceReady] = useState(false)
  useEffect(() => {
    void ensureNamespaceLoaded('customers').then(() => setNamespaceReady(true))
  }, [])

  const controller = useConsentControllerSelection(existingControllerLegalEntityIds)
  const { controllerLegalEntityId, sitesResolved } = controller
  const access = useAccess()
  const privacy = usePrivacyDeclarations(customerId, sitesResolved && can(access, 'customer.consent.read'))
  const controllers = privacy.data ?? []
  const privacyOptions = usePrivacySignatureOptionsByController(
    customerId,
    controllers.map((entry) => entry.controllerLegalEntityId),
    can(access, 'customer.privacy.signature.request'),
  )
  const privacyState = controllers.find((entry) => entry.controllerLegalEntityId === controllerLegalEntityId)

  const {
    data: preferences,
    isLoading: prefsLoading,
    isError: prefsIsError,
    error: prefsError,
    refetch: refetchPrefs,
  } = useCustomerCommunicationPreferences(customerId, controllerLegalEntityId, sitesResolved)
  const {
    data: history,
    isLoading: historyLoading,
    isError: historyIsError,
    error: historyError,
    refetch: refetchHistory,
  } = useCustomerCommunicationHistory(customerId, controllerLegalEntityId, sitesResolved)
  const {
    grantOpen,
    setGrantOpen,
    revokeOpen,
    setRevokeOpen,
    purpose,
    setPurpose,
    textSnapshot,
    setTextSnapshot,
    isPending,
    submitGrant,
    submitRevoke,
  } = useCustomerConsentActions(customerId, contactEmail, preferences)

  const ready = namespaceReady && sitesResolved && !prefsLoading
  useConsentDialogAction(ready, isPending || !preferences, setGrantOpen, setRevokeOpen)

  if (!ready) {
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
        <ConsentPanelHeader
          controller={controller}
          controllerName={preferences?.controller_legal_entity_name}
        />
        <CardContent className='space-y-4'>
          <ConsentPreferencesContent
            preferences={preferences}
            isError={prefsIsError}
            error={prefsError}
            onRetry={() => void refetchPrefs()}
            actions={
              <ConsentRecordButtons customerId={customerId} disabled={isPending || !preferences} />
            }
            sources={
              <ConsentSourceNote
                customerId={customerId}
                rows={(preferences?.preferences ?? []).filter((row) => MARKETING_PURPOSES.has(row.purpose))}
                state={privacyState}
              />
            }
          />
        </CardContent>
      </Card>

      <CustomerPrivacyCards customerId={customerId} controllers={controllers} optionsByController={privacyOptions} />

      <ConsentHistoryCard
        customerId={customerId}
        receipts={privacyState?.receipts}
        privacyState={privacyState}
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
