import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { PrivacyControllerState } from '@/api/customer-privacy-declarations'
import type { SignatureOptions } from '@/api/estimate-signature'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { SignatureTabletDialog, SigningLinkDialog } from '@/components/workshop/EstimateSignatureDialogs'
import {
  createCustomerPrivacyActions,
  lastUnsuccessfulPrivacyRequest,
  type CustomerPrivacyContext,
  type CustomerPrivacyRecord,
} from '@/features/actions/customer-privacy-actions'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { RegistryActionRow, type RegistryActionRowProps } from '@/features/actions/RegistryActionRow'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { executeEntityAction, findEntityActionById } from '@/features/actions/entity-action'
import { toast } from 'sonner'
import { formatDate, formatDateTime } from '@/lib/format'
import { translateEnumWithGenericFallback } from '@/lib/i18n'
import { PaperSignatureDialog } from './PaperSignatureDialog'
import { PrivacyTemplateNotice } from './PrivacyTemplateNotice'
import { describePrivacyAttempt, notAppliedFields, notAppliedReason, privacyCardStatus, type PrivacyCardStatus } from './privacy-declaration-view'
import { useCustomerPrivacyHandlers } from './use-customer-privacy-handlers'

const SIGN_ACTIONS = [ids.customerPrivacyTablet, ids.customerPrivacyLinkEmail, ids.customerPrivacyLinkHandout]
const REQUEST_ACTIONS = [
  ids.customerPrivacyShowLink,
  ids.customerPrivacyRefresh,
  ids.customerPrivacyWithdraw,
  ids.customerPrivacySignedPdf,
  ids.customerPrivacyPaperProof,
]
const PAPER_ACTIONS = [ids.customerPrivacyPrintTemplate, ids.customerPrivacyPaper]

function statusTone(status: PrivacyCardStatus): string {
  switch (status.kind) {
    case 'current':
      return 'PRIVACY_CURRENT'
    case 'newVersionOpen':
      return 'PRIVACY_NEW_VERSION'
    case 'requestOpen':
      return 'PRIVACY_REQUEST_OPEN'
    case 'never':
      return 'PRIVACY_NEVER'
  }
}

function PrivacyStatusLine({ status }: { status: PrivacyCardStatus }) {
  const { t } = useTranslation('customers')
  switch (status.kind) {
    case 'current':
      return (
        <p className='text-sm font-medium' data-testid='privacy-status'>
          {status.receipt.source === 'PAPER'
            ? t('privacy.status.currentPaper', {
                version: status.receipt.noticeTextVersion,
                date: formatDate(status.receipt.suppliedAt),
              })
            : t('privacy.status.current', {
                version: status.receipt.noticeTextVersion,
                date: formatDateTime(status.receipt.suppliedAt),
              })}
        </p>
      )
    case 'newVersionOpen':
      return (
        <p className='text-sm font-medium' data-testid='privacy-status'>
          {t('privacy.status.newVersionOpen')}
          <span className='block text-xs font-normal text-muted-foreground'>
            {t('privacy.status.lastSigned', {
              version: status.receipt.noticeTextVersion,
              date: status.receipt.source === 'PAPER' ? formatDate(status.receipt.suppliedAt) : formatDateTime(status.receipt.suppliedAt),
            })}
          </span>
        </p>
      )
    case 'requestOpen':
      return (
        <p className='text-sm font-medium' data-testid='privacy-status'>
          {t('privacy.status.requestOpen', { date: formatDateTime(status.request.sentAt ?? status.request.createdAt) })}
        </p>
      )
    case 'never':
      return (
        <p className='text-sm font-medium' data-testid='privacy-status'>
          {t('privacy.status.never')}
        </p>
      )
  }
}

/** The last request that led nowhere, with "Neu senden" (AUT-2829). */
function LastAttempt({ rowProps }: { rowProps: RegistryActionRowProps<CustomerPrivacyRecord, CustomerPrivacyContext> }) {
  const { t } = useTranslation('customers')
  const attempt = lastUnsuccessfulPrivacyRequest(rowProps.record.state)
  if (!attempt) return null
  return (
    <div className='space-y-2 rounded border p-3 text-sm' data-testid='privacy-last-attempt'>
      <p className='break-words'>{describePrivacyAttempt(attempt, t)}</p>
      <div className='flex flex-wrap items-start gap-2'>
        <RegistryActionRow
          {...rowProps}
          ids={[ids.customerPrivacyResend]}
          reasonIdPrefix={`${rowProps.reasonIdPrefix}-attempt`}
        />
      </div>
    </div>
  )
}

/** The fields of the last signature that were not applied, each with its reason (anti-surprise for the advisor). */
function NotAppliedFields({ state }: { state: PrivacyControllerState }) {
  const { t } = useTranslation('customers')
  useTranslation('enums')
  const receipt = state.receipts[0]
  const fields = receipt ? notAppliedFields(receipt) : []
  if (fields.length === 0) return null
  return (
    <div className='rounded border p-3 text-sm' data-testid='privacy-not-applied'>
      <p className='font-medium'>{t('privacy.notApplied.title')}</p>
      <ul className='mt-1 list-disc space-y-0.5 pl-5'>
        {fields.map((field) => (
          <li key={`${field.purpose}-${field.channel}`}>
            {t('privacy.notApplied.line', {
              purpose: translateEnumWithGenericFallback('consentPurpose', field.purpose),
              channel: translateEnumWithGenericFallback('consentChannel', field.channel),
              reason: notAppliedReason(field.outcome, t),
            })}
          </li>
        ))}
      </ul>
    </div>
  )
}

function buildPrivacyRecord(
  customerId: string,
  state: PrivacyControllerState,
  options: SignatureOptions | null,
): CustomerPrivacyRecord {
  return { customerId, state, options }
}

type CardProps = {
  customerId: string
  state: PrivacyControllerState
  options: SignatureOptions | null
  access: Access
  /** Only one card answers `?action=<id>` (Strg+K), so a second controller does not run it twice. */
  handlesActionParam: boolean
}

function CustomerPrivacyCardBody({ customerId, state, options, access, handlesActionParam }: CardProps) {
  const { t } = useTranslation('customers')
  const navigate = useNavigate()
  const record = useMemo(() => buildPrivacyRecord(customerId, state, options), [customerId, options, state])
  const handlers = useCustomerPrivacyHandlers(record)
  const actions = useMemo(() => createCustomerPrivacyActions(t), [t])
  const context = useMemo<CustomerPrivacyContext>(
    () => ({ page: handlers.page, navigate: (href) => void navigate(href) }),
    [handlers.page, navigate],
  )
  // A `?action=<id>` link runs the action like its button; an unavailable one says why instead of doing nothing.
  const runLinkedAction = useCallback(
    (actionId: string) => {
      if (!handlesActionParam || !access.ready) return false
      const action = findEntityActionById(actions, actionId, record, context)
      if (!action) return false
      if (!action.isAllowed(access)) return true
      if (action.isEnabled(record)) executeEntityAction(action, record, context)
      else toast.info(action.unavailableReason?.(record) ?? t('privacy.errors.generic'))
      return true
    },
    [access, actions, context, handlesActionParam, record, t],
  )
  useActionParamDispatch(runLinkedAction)
  const status = privacyCardStatus(state)
  const rowProps = { actions, record, context, access, busy: handlers.busy, reasonIdPrefix: `privacy-reason-${state.controllerLegalEntityId}` }

  return (
    <Card data-testid='customer-privacy-card'>
      <CardHeader>
        <div className='flex items-center gap-2'>
          <CardTitle>{t('privacy.title')}</CardTitle>
          <InfoHint label={t('privacy.hintLabel')}>{t('privacy.infoText')}</InfoHint>
        </div>
        <p className='text-sm text-muted-foreground'>{state.controllerName}</p>
      </CardHeader>
      <CardContent className='space-y-3'>
        <div className='flex flex-wrap items-center gap-2'>
          <StatusBadge status={statusTone(status)} />
          <PrivacyStatusLine status={status} />
        </div>
        <LastAttempt rowProps={rowProps} />
        <NotAppliedFields state={state} />
        <div className='flex flex-wrap items-start gap-2' data-testid='privacy-actions'>
          <RegistryActionRow {...rowProps} ids={SIGN_ACTIONS} />
          <RegistryActionRow {...rowProps} ids={PAPER_ACTIONS} />
          <RegistryActionRow {...rowProps} ids={REQUEST_ACTIONS} />
        </div>
        <PrivacyTemplateNotice state={state} access={access} />
        <SignatureTabletDialog
          open={handlers.tabletOpen}
          options={options}
          busy={handlers.busy}
          onSend={(clientId) => void handlers.sendToTablet(clientId)}
          onClose={handlers.closeTablet}
        />
        <SigningLinkDialog requestId={handlers.linkRequestId} onClose={handlers.closeLink} />
        {handlers.paperOpen ? (
          <PaperSignatureDialog state={state} busy={handlers.busy} onSave={(body) => void handlers.savePaper(body)} onClose={handlers.closePaper} />
        ) : null}
      </CardContent>
    </Card>
  )
}

/** One "Datenschutzerklärung" card per controller (AUT-2736). */
export function CustomerPrivacyCards({
  customerId,
  controllers,
  optionsByController,
}: {
  customerId: string
  controllers: PrivacyControllerState[]
  optionsByController: Map<string, SignatureOptions | null>
}) {
  const access = useAccess()
  return (
    <>
      {controllers.map((state, index) => (
        <CustomerPrivacyCardBody
          key={state.controllerLegalEntityId}
          customerId={customerId}
          state={state}
          options={optionsByController.get(state.controllerLegalEntityId) ?? null}
          access={access}
          handlesActionParam={index === 0}
        />
      ))}
    </>
  )
}
