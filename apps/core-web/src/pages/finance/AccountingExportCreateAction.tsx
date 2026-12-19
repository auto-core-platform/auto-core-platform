import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { AccountingExportReadinessResponse } from '@/api/useAccountingExportReadiness'
import { buildAccountingExportCreateLink, type AccountingExportScope } from './accounting-export-links'

/** Primary "create export" action of the readiness page: a link when exportable, otherwise disabled. */
export function AccountingExportCreateAction({
  response,
  scope,
  disabled = false,
}: {
  response: AccountingExportReadinessResponse | undefined
  scope: AccountingExportScope
  disabled?: boolean
}) {
  const { t } = useTranslation('finance')
  const enabled = !disabled && Boolean(response?.exportProfile.canGenerate) && (response?.summary.exportableCount ?? 0) > 0
  if (!enabled) {
    return (
      <Button disabled className="min-h-11">
        {t('actions.openExportSettings')}
      </Button>
    )
  }
  return (
    <Button asChild className="min-h-11">
      <Link to={buildAccountingExportCreateLink(scope)}>{t('actions.openExportSettings')}</Link>
    </Button>
  )
}
