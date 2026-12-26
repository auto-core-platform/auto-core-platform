import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { PurchaseOrder } from '@/api/types'
import type { OrderFileGroup } from '@/api/order-files'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { createOrderFileActions, type OrderFileAction } from '@/features/actions/order-file-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { canSendPurchaseOrder } from '@/features/actions/action-role-predicates'
import { formatDate } from '@/lib/format'
import { OrderFileDialogs } from './OrderFileDialogs'
import { useOrderFileRow } from './use-order-file-row'

function RowStatus({ file }: { file: OrderFileGroup }) {
  const { t } = useTranslation('finance')
  if (file.changed) return <p className="text-destructive">{t('orderFiles.changed')}</p>
  if (!file.uploadedAt) return <p className="text-muted-foreground">{t('orderFiles.open')}</p>
  return (
    <p className="text-muted-foreground">
      {t('orderFiles.uploaded', { date: formatDate(file.uploadedAt) })}
      {file.portalOrderNumber ? ` · ${t('orderFiles.portalNumberShort', { number: file.portalOrderNumber })}` : ''}
    </p>
  )
}

function RowIssues({ file }: { file: OrderFileGroup }) {
  const { t } = useTranslation('finance')
  if (file.issues.length === 0) return null
  return (
    <ul className="text-destructive" data-testid="po-order-file-issues">
      {file.issues.map((issue) => (
        <li key={`${issue.line}-${issue.field}-${issue.code}`}>
          {t(issue.line === 0 ? 'orderFiles.issueRecord' : 'orderFiles.issueLine', {
            line: issue.line,
            field: t(`orderSetup.fields.${issue.field}`),
            problem: t(`orderFiles.issues.${issue.code}` as 'orderFiles.issues.TOO_LONG'),
          })}
        </li>
      ))}
    </ul>
  )
}

export function OrderFileRow({
  po,
  file,
  beforeAction,
  register,
}: {
  po: PurchaseOrder
  file: OrderFileGroup
  beforeAction: () => Promise<boolean> | undefined
  register: (settingId: string, actions: OrderFileAction[]) => () => void
}) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const name = file.brandNames.join(', ') || t('orderFiles.noBrand')
  const row = useOrderFileRow(po.id, file, beforeAction)
  const { download, askConfirm, copy } = row

  const { needsDownload } = file
  const done = Boolean(file.uploadedAt) && !file.changed
  const actions = useMemo(
    () =>
      createOrderFileActions(
        t,
        name,
        {
          settingId: file.settingId,
          method: file.method,
          canDownload: file.issues.length === 0,
          canConfirm: !needsDownload && !done,
        },
        { download, confirm: askConfirm, copy },
      ),
    [t, name, file.settingId, file.method, file.issues.length, needsDownload, done, download, askConfirm, copy],
  )
  useEffect(() => register(file.settingId, Object.values(actions)), [register, file.settingId, actions])

  const blockedReason =
    file.method === 'FILE' && file.issues.length > 0
      ? t('orderFiles.blockedByLines')
      : needsDownload
        ? t('orderFiles.downloadFirst')
        : null
  const shared = { record: po, runContext: {}, access, showIcon: true, className: 'h-auto min-h-11 whitespace-normal' } as const

  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0" data-testid="po-order-file">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="font-medium">{name}</h3>
        <span className="text-muted-foreground">
          {[file.formatName, t('shared.itemsCount', { count: file.lines.length })].filter(Boolean).join(' · ')}
        </span>
      </div>
      <RowStatus file={file} />
      <RowIssues file={file} />
      <div className="flex flex-wrap gap-2">
        <RegistryActionButton action={actions.download} variant="default" whenUnavailable="disable" {...shared} />
        <RegistryActionButton action={actions.copy} variant="outline" {...shared} />
        {file.portalUrl && canSendPurchaseOrder(access) && (
          <Button asChild variant="outline" className="min-h-11">
            <a href={file.portalUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
              {t('orderFiles.openPortal')}
            </a>
          </Button>
        )}
        {!done && <RegistryActionButton action={actions.confirm} variant="outline" {...shared} />}
      </div>
      {!done && canSendPurchaseOrder(access) && (
        <DisabledReason id={`po-order-file-reason-${file.settingId}`} reason={blockedReason} />
      )}
      <OrderFileDialogs file={file} name={name} row={row} />
    </li>
  )
}
