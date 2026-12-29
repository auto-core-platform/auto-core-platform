import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle } from 'lucide-react'

import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useSignatureOptions, useSignatureRequestsOfVersions, type SignatureRequest } from '@/api/estimate-signature'
import type { WorkshopEstimate } from '@/api/workshop-estimates'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { InfoHint } from '@/components/ui/info-hint'
import {
  SignatureEvidenceDialog,
  SignatureTabletDialog,
  SigningLinkDialog,
} from '@/components/workshop/EstimateSignatureDialogs'
import { RegistryActionRow } from '@/features/actions/RegistryActionRow'
import {
  buildEstimateSignatureRecord,
  createEstimateSignatureActions,
  type EstimateSignatureContext,
} from '@/features/actions/estimate-signature-actions'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { latestDownloadableEstimateVersion } from '@/features/actions/work-order-estimate-actions'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import { workOrderDetailPath } from '@/features/actions/work-order-detail-actions'
import {
  describeSignatureChannel,
  signatureTone,
  signatureWarning,
} from '@/features/workshop/estimate-signature-view'
import { useEstimateSignatureHandlers } from '@/features/workshop/use-estimate-signature-handlers'
import { formatDateTime } from '@/lib/format'
import { can } from '@/access/access'

const CREATE_ACTIONS = [ids.estimateSignatureTablet, ids.estimateSignatureLinkEmail, ids.estimateSignatureLinkHandout]
const REQUEST_ACTIONS = [
  ids.estimateSignatureShowLink,
  ids.estimateSignatureRemind,
  ids.estimateSignatureRefresh,
  ids.estimateSignatureResend,
  ids.estimateSignatureWithdraw,
  ids.estimateSignatureSignedPdf,
  ids.estimateSignatureEvidence,
]

function formatOptional(value: string | null | undefined): string {
  return value ? formatDateTime(value) : '—'
}

function SignatureStatusBlock({ request }: { request: SignatureRequest }) {
  const { t } = useTranslation('workshop')
  const rows: Array<[string, string]> = [
    [t('estimateSignature.fields.channel'), describeSignatureChannel(request, t)],
    [t('estimateSignature.fields.sentAt'), formatOptional(request.sentAt)],
    [t('estimateSignature.fields.lastChecked'), formatOptional(request.lastObservedAt)],
  ]
  if (request.signedAt) {
    rows.push([t('estimateSignature.fields.signedAt'), formatDateTime(request.signedAt)])
    rows.push([t('estimateSignature.fields.signee'), request.signeeName ?? '—'])
  }
  return (
    <div className='space-y-2' data-testid='signature-status'>
      <StatusBadge status={signatureTone(request.status)} />
      <dl className='grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]'>
        {rows.map(([label, value]) => (
          <div key={label} className='contents'>
            <dt className='text-muted-foreground'>{label}</dt>
            <dd className='min-w-0 break-words font-medium'>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function SignatureWarningBanner({ request }: { request: SignatureRequest | null }) {
  const { t } = useTranslation('workshop')
  const warning = signatureWarning(request)
  if (!warning) return null
  return (
    <Alert variant='destructive' data-testid={`signature-warning-${warning}`}>
      <AlertTriangle className='h-4 w-4' aria-hidden='true' />
      <AlertTitle>{t(`estimateSignature.warning.${warning}.title`)}</AlertTitle>
      <AlertDescription>{t(`estimateSignature.warning.${warning}.next`)}</AlertDescription>
    </Alert>
  )
}

function SignatureHistory({ versions, byVersion }: { versions: Array<{ id: string; version: number }>; byVersion: Map<string, SignatureRequest[]> }) {
  const { t } = useTranslation('workshop')
  const rows = versions.flatMap((version) =>
    (byVersion.get(version.id) ?? []).map((request) => ({ version: version.version, request })),
  )
  if (rows.length === 0) return null
  return (
    <details className='text-sm' data-testid='signature-history'>
      <summary className='flex min-h-11 cursor-pointer items-center font-medium'>
        {t('estimateSignature.history.title', { count: rows.length })}
      </summary>
      <ul className='divide-y rounded border'>
        {rows.map(({ version, request }) => (
          <li key={request.id} className='flex flex-wrap items-center gap-2 p-2'>
            <span className='text-muted-foreground'>{t('estimateCard.versionLabel', { version })}</span>
            <StatusBadge status={signatureTone(request.status)} />
            <span className='min-w-0 break-words'>{describeSignatureChannel(request, t)}</span>
            <span className='text-xs text-muted-foreground'>{formatDateTime(request.createdAt)}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

function sentVersionIds(estimate: WorkshopEstimate | null): string[] {
  return (estimate?.versions ?? []).filter((candidate) => candidate.status !== 'DRAFT').map((candidate) => candidate.id)
}

function useSignatureData(estimate: WorkshopEstimate | null, access: Access) {
  const version = latestDownloadableEstimateVersion(estimate)
  const canRequest = can(access, 'workshop.estimate.signature.request')
  const askOptions = canRequest && version?.status === 'SENT'
  const versionIds = useMemo(() => sentVersionIds(estimate), [estimate])
  const history = useSignatureRequestsOfVersions(versionIds, can(access, 'workshop.estimate.read'))
  const options = useSignatureOptions(version?.id ?? null, askOptions)
  const request = (version && history.byVersion.get(version.id)?.[0]) || null
  return { canRequest, history, options, request, waitingForOptions: askOptions && options.isLoading }
}

function useSignatureRecord(props: EstimateSignatureSectionProps, access: Access) {
  const { estimate, orderId, orderStatus, isLocked } = props
  const { canRequest, history, options, request, waitingForOptions } = useSignatureData(estimate, access)
  const record = useMemo(
    () => buildEstimateSignatureRecord({ orderId, orderStatus, isLocked, estimate, request, options: options.data ?? null }),
    [estimate, isLocked, options.data, orderId, orderStatus, request],
  )
  return { record, history, canRequest, ready: !history.isLoading && !waitingForOptions }
}

export interface EstimateSignatureSectionProps {
  orderId: string
  orderStatus: string
  isLocked: boolean
  estimate: WorkshopEstimate | null
}

/** Without a connection or a way to start a request, and without earlier ones, there is nothing to do: no dead buttons. */
function hasSignatureWork(
  actions: ReturnType<typeof createEstimateSignatureActions>,
  record: ReturnType<typeof useSignatureRecord>['record'],
  canRequest: boolean,
  byVersion: ReturnType<typeof useSignatureRecord>['history']['byVersion'],
): boolean {
  if ([...byVersion.values()].some((requests) => requests.length > 0)) return true
  return canRequest && actions.some((action) => CREATE_ACTIONS.some((id) => id === action.id) && action.isEnabled(record))
}

/**
 * "Unterschrift (autosign)" of the KVA card (AUT-2735): the status of the last sent version's request, the warning
 * banner, the registered actions with their reasons and the history of all requests. The status follows the
 * `signature_request` realtime event, so an open card changes without a reload.
 */
export function EstimateSignatureSection(props: EstimateSignatureSectionProps) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useAccess()
  const { record, history, canRequest, ready } = useSignatureRecord(props, access)
  const handlers = useEstimateSignatureHandlers(record)
  const actions = useMemo(() => createEstimateSignatureActions(t, workOrderDetailPath), [t])
  const context = useMemo<EstimateSignatureContext>(
    () => ({ page: handlers.page, navigate: (href) => void navigate(href) }),
    [handlers.page, navigate],
  )
  useRegistryActionParam(actions, ready && record.version ? record : null, context, access)

  const versions = props.estimate?.versions ?? []
  if (!record.version || !hasSignatureWork(actions, record, canRequest, history.byVersion)) return null
  const buttonProps = { actions, record, context, access, busy: handlers.busy, reasonIdPrefix: 'signature-reason' }

  return (
    <section aria-labelledby='estimate-signature-heading' className='space-y-2 border-t pt-3' data-testid='estimate-signature'>
      <div className='flex items-center gap-2'>
        <h3 id='estimate-signature-heading' className='text-sm font-semibold'>
          {t('estimateSignature.title')}
        </h3>
        <InfoHint label={t('estimateSignature.hintLabel')}>{t('estimateSignature.infoText')}</InfoHint>
      </div>
      {record.request ? (
        <SignatureStatusBlock request={record.request} />
      ) : null}
      <SignatureWarningBanner request={record.request} />
      <div className='flex flex-wrap items-start gap-2' data-testid='signature-actions'>
        <RegistryActionRow {...buttonProps} ids={CREATE_ACTIONS} />
        <RegistryActionRow {...buttonProps} ids={REQUEST_ACTIONS} />
      </div>
      <SignatureHistory versions={versions} byVersion={history.byVersion} />

      <SignatureTabletDialog
        open={handlers.tabletOpen}
        options={record.options}
        busy={handlers.busy}
        onSend={(clientId) => void handlers.sendToTablet(clientId)}
        onClose={handlers.closeTablet}
      />
      <SigningLinkDialog requestId={handlers.linkRequestId} onClose={handlers.closeLink} />
      <SignatureEvidenceDialog requestId={handlers.evidenceRequestId} onClose={handlers.closeEvidence} />
    </section>
  )
}
