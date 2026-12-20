import { useTranslation } from 'react-i18next'

import type { Access } from '@/access/access'
import type { PrivacyCheck, PrivacyVersion } from '@/api/privacy-declaration-templates'
import { Badge } from '@/components/ui/badge'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
  createAutosignPrivacyVersionActions,
  privacyPublishBlockedReason,
  type PrivacyVersionContext,
} from '@/features/actions/autosign-privacy-actions'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { formatDateTime } from '@/lib/format'

type Props = { version: PrivacyVersion; access: Access; context: PrivacyVersionContext; busy: boolean }

const ROW_ACTIONS = [ids.autosignPrivacyValidate, ids.autosignPrivacyEditManifest, ids.autosignPrivacyPublish, ids.autosignPrivacyRetire]

function CheckResult({ check }: { check: PrivacyCheck | null }) {
  const { t } = useTranslation('settings')
  if (!check) return <p className='text-sm text-muted-foreground'>{t('autosign.privacy.check.none')}</p>
  if (check.ok) {
    return <p role='status' className='text-sm font-medium text-success'>{t('autosign.privacy.check.ok')}</p>
  }
  return (
    <div className='space-y-1 text-sm' data-testid='privacy-check-issues'>
      <p role='alert' className='font-medium text-destructive'>{t('autosign.privacy.check.failed', { count: check.issues.length })}</p>
      <ul className='list-disc space-y-1 pl-5'>
        {check.issues.map((issue) => (
          <li key={`${issue.rule}-${issue.field}`} className='break-words'>
            <code className='font-mono'>{issue.field}</code>: {t(`autosign.privacy.rules.${issue.rule}`)}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** One template version: status, hash of the exact PDF, texts versions, check result and its row actions. */
export function PrivacyVersionCard({ version, access, context, busy }: Props) {
  const { t } = useTranslation('settings')
  const actions = createAutosignPrivacyVersionActions(t)
  const locked = version.status !== 'DRAFT'
  const publishReason = privacyPublishBlockedReason(version, t)
  const reasonId = `privacy-publish-reason-${version.id}`
  const consentCount = version.fieldManifest.filter((entry) => entry.kind === 'CONSENT').length

  return (
    <li className='space-y-3 rounded-md border p-3 sm:p-4' data-testid='privacy-version'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='font-medium'>{t('autosign.privacy.version', { number: version.versionNumber })}</span>
        <Badge variant={version.status === 'PUBLISHED' ? 'default' : 'secondary'}>{t(`autosign.privacy.status.${version.status}`)}</Badge>
      </div>
      <dl className='grid gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2'>
        <div className='min-w-0'>
          <dt className='inline'>{t('autosign.privacy.fields.sha')}: </dt>
          <dd className='inline break-all font-mono' title={version.pdfSha256}>{version.pdfSha256.slice(0, 16)}…</dd>
        </div>
        <div>{t('autosign.privacy.fields.noticeVersion')}: {version.noticeTextVersion}</div>
        <div>{t('autosign.privacy.fields.consentVersion')}: {version.consentTextVersion}</div>
        <div>{t('autosign.privacy.fields.requiresResign')}: {version.requiresResign ? t('autosign.privacy.yes') : t('autosign.privacy.no')}</div>
        <div>{t('autosign.privacy.consentCount', { count: consentCount })}</div>
        {version.publishedAt ? <div>{t('autosign.privacy.publishedAt', { date: formatDateTime(version.publishedAt) })}</div> : null}
        {version.retiredAt ? <div>{t('autosign.privacy.retiredAt', { date: formatDateTime(version.retiredAt) })}</div> : null}
      </dl>
      {locked ? null : <CheckResult check={version.check} />}
      <div className='flex flex-wrap items-center gap-2'>
        {ROW_ACTIONS.map((actionId) => (
          <RegistryActionByIdButton
            key={actionId}
            definitions={actions}
            actionId={actionId}
            record={version}
            runContext={context}
            access={access}
            variant='outline'
            className={actionId === ids.autosignPrivacyRetire ? 'min-h-11 text-destructive' : 'min-h-11'}
            disabled={busy}
            aria-describedby={actionId === ids.autosignPrivacyPublish ? disabledReasonDescribedBy(reasonId, publishReason) : undefined}
          />
        ))}
      </div>
      <DisabledReason id={reasonId} reason={publishReason} />
    </li>
  )
}
