import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { ACTION_DIALOG_SEARCH_PARAM, useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useAccess } from '@/access/use-access'
import { canManageCustomerConsent, canReadCustomerConsent } from '@/features/actions/action-role-predicates'
import { useAdvertisingBlock } from '@/api/customer-advertising-block'
import { useBlockReminder } from './advertising-block/use-block-reminder'
import { createCustomerPageActions } from '@/features/actions/customer-vehicle-page-actions'
import { useLocation } from 'react-router-dom'
import { useEffect, useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { useCustomerCommunicationHistory, useCustomerCommunicationPreferences } from '@/api/customer-consent'
import { ConsentSourceNote } from './privacy/ConsentSourceNote'
import { CustomerPrivacyCards } from './privacy/CustomerPrivacyCard'
import { CustomerGdprErasureCard } from './privacy/CustomerGdprErasureCard'
import { useConsentPrivacyData } from './privacy/use-consent-privacy-data'
import { ConsentGrantDialog } from './consent-grant-dialog'
import { toGrantContact, type GrantContact } from './consent-grant-model'
import { useCustomerConsentActions } from './useCustomerConsentActions'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { CardSkeleton } from '@/components/ui/skeleton-presets'
import { useConsentControllerSelection } from './customer-consent-controller'
import {
  ConsentControllerSelect,
  ConsentHistoryCard,
  ConsentPreferencesContent,
  ConsentRevokeDialog,
  MARKETING_PURPOSES,
} from './customer-consent-parts'

type CustomerConsentPanelProps = {
  customerId: string
  contactEmail?: string | null
  contactPhone?: string | null
  existingControllerLegalEntityIds?: string[]
}

function useConsentDialogAction(
  ready: boolean,
  disabled: boolean,
  canRevoke: boolean,
  grantBlocked: boolean,
  setGrantOpen: (open: boolean) => void,
  setRevokeOpen: (open: boolean) => void,
) {
  const access = useAccess()
  const location = useLocation()
  useActionParamOpen(ready ? [ENTITY_ACTION_IDS.customerGrantConsent, ENTITY_ACTION_IDS.customerRevokeConsent] : [], () => {
    if (disabled || !canManageCustomerConsent(access)) return
    const action = new URLSearchParams(location.search).get(ACTION_DIALOG_SEARCH_PARAM)
    if (action === ENTITY_ACTION_IDS.customerGrantConsent && !grantBlocked) setGrantOpen(true)
    if (action === ENTITY_ACTION_IDS.customerRevokeConsent && canRevoke) setRevokeOpen(true)
  })
}

/** Why granting is blocked: the registry action `grant` owns the rule (page button, Cmd+K and list rows share it). */
function useGrantBlockedReason(customerId: string, contact: GrantContact): string | null {
  const { t } = useTranslation('customers')
  return createCustomerPageActions(t).grant.unavailableReason?.({ id: customerId, ...contact }) ?? null
}

const GRANT_REASON_ID = 'consent-grant-disabled-reason'

/** Scrolls to the email field of the contact card and focuses its edit control (view only, nothing is saved). */
function focusEmailField() {
  const field = document.getElementById('customer-email-field')
  field?.scrollIntoView({ block: 'center' })
  field?.querySelector<HTMLElement>('button, input')?.focus()
}

type MarketingSourceNoteProps = {
  customerId: string
  preferences: ReturnType<typeof useCustomerCommunicationPreferences>['data']
  state: ComponentProps<typeof ConsentSourceNote>['state']
}

function MarketingSourceNote({ customerId, preferences, state }: MarketingSourceNoteProps) {
  const rows = (preferences?.preferences ?? []).filter((row) => MARKETING_PURPOSES.has(row.purpose))
  return <ConsentSourceNote customerId={customerId} rows={rows} state={state} />
}

function ConsentRecordButtons({
  customerId,
  contact,
  disabled,
  canRevoke,
}: {
  customerId: string
  contact: GrantContact
  disabled: boolean
  canRevoke: boolean
}) {
  const grantBlockedReason = useGrantBlockedReason(customerId, contact)
  const { t } = useTranslation('customers')
  const actions = createCustomerPageActions(t)
  const access = useAccess()
  const actionNavigation = useRecordActionNavigation()
  const revokeReason = canRevoke ? null : t('consent.revokeNoneGranted')
  const block = useAdvertisingBlock(customerId, canReadCustomerConsent(access))
  return (
    <div className='flex flex-col items-end gap-1'>
      <div className='flex flex-wrap gap-2 justify-end'>
        <RegistryActionButton
          action={actions.grant}
          record={{ id: customerId, ...contact }}
          runContext={actionNavigation}
          access={access}
          disabled={disabled}
          aria-describedby={disabledReasonDescribedBy(GRANT_REASON_ID, grantBlockedReason)}
        />
        <RegistryActionButton
          variant='secondary'
          action={actions.revoke}
          record={{ id: customerId }}
          runContext={actionNavigation}
          access={access}
          disabled={disabled || !canRevoke}
          aria-describedby={disabledReasonDescribedBy('consent-revoke-reason', revokeReason)}
        />
        <RegistryActionButton
          variant='secondary'
          action={actions.setAdvertisingBlock}
          record={{ id: customerId, advertisingBlocked: block.data?.mail_stop?.active }}
          runContext={actionNavigation}
          access={access}
        />
      </div>
      <DisabledReason id={GRANT_REASON_ID} reason={grantBlockedReason} />
      <DisabledReason id='consent-revoke-reason' reason={revokeReason} />
      {grantBlockedReason ? (
        <Button type='button' variant='link' className='min-h-11' data-action-exempt='ui-state' onClick={focusEmailField}>
          {t('consent.goToContact')}
        </Button>
      ) : null}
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
  contactPhone,
  existingControllerLegalEntityIds,
}: CustomerConsentPanelProps) {
  const { t: tCommon } = useTranslation('common')
  const [namespaceReady, setNamespaceReady] = useState(false)
  useEffect(() => {
    void ensureNamespaceLoaded('customers').then(() => setNamespaceReady(true))
  }, [])

  const controller = useConsentControllerSelection(existingControllerLegalEntityIds)
  const { controllerLegalEntityId, sitesResolved } = controller
  const { controllers, optionsByController: privacyOptions, selected: privacyState } = useConsentPrivacyData(
    customerId,
    controllerLegalEntityId,
    sitesResolved,
  )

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
    revokeTargets,
    selectedTargets,
    toggleRevokeTarget,
    isPending,
    submitRevoke,
  } = useCustomerConsentActions(customerId, contactEmail, preferences)

  const contact = toGrantContact(contactEmail, contactPhone)
  const remindOfBlock = useBlockReminder(customerId)
  const ready = namespaceReady && sitesResolved && !prefsLoading
  const grantBlockedReason = useGrantBlockedReason(customerId, contact)
  useConsentDialogAction(ready, isPending || !preferences, revokeTargets.length > 0, grantBlockedReason !== null, setGrantOpen, setRevokeOpen)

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
              <ConsentRecordButtons
                customerId={customerId}
                contact={contact}
                disabled={isPending || !preferences}
                canRevoke={revokeTargets.length > 0}
              />
            }
            sources={
              <MarketingSourceNote customerId={customerId} preferences={preferences} state={privacyState} />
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

      <CustomerGdprErasureCard customerId={customerId} />

      <ConsentGrantDialog
        open={grantOpen}
        onOpenChange={setGrantOpen}
        customerId={customerId}
        contact={contact}
        preferences={preferences}
        onGranted={remindOfBlock}
      />

      <ConsentRevokeDialog
        open={revokeOpen}
        onOpenChange={setRevokeOpen}
        targets={revokeTargets}
        selectedCount={selectedTargets.length}
        isSelected={(key) => selectedTargets.some((target) => target.key === key)}
        onToggle={toggleRevokeTarget}
        pending={isPending}
        onConfirm={() => void submitRevoke()}
      />
    </div>
  )
}
