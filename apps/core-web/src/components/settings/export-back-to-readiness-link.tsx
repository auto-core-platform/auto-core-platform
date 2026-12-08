import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  buildAccountingExportReadinessLink,
  type AccountingExportScope,
} from '@/pages/finance/accounting-export-links'

export function ExportBackToReadinessLink({ scope }: { scope: AccountingExportScope }) {
  const { t } = useTranslation('settings')
  return (
    <Button variant="link" asChild className="min-h-11">
      <Link to={buildAccountingExportReadinessLink(scope)}>{t('accountingExport.actions.backToReadiness')}</Link>
    </Button>
  )
}
