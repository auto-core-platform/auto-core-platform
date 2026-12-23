import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAccountingExportDrafts, type AccountingExportDraftRange } from '@/api/useAccountingExportDrafts'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const DRAFT_LISTS = [
  { count: 'purchaseInvoices', label: 'accountingExportReadiness.drafts.purchaseInvoices', path: APP_ROUTE_PATHS.purchaseBills },
  { count: 'creditNotes', label: 'accountingExportReadiness.drafts.creditNotes', path: APP_ROUTE_PATHS.creditNotes },
] as const

/** Drafts dated in the range are in no export; says so with links, blocks nothing (AUT-2894). */
export function AccountingExportDraftNotice({ className, ...range }: AccountingExportDraftRange & { className?: string }) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const allowed = can(useAccess(), 'accounting_export.read')
  const { data } = useAccountingExportDrafts(range, allowed)
  const lists = DRAFT_LISTS.map((list) => ({ ...list, value: data?.[list.count] ?? 0 })).filter((list) => list.value > 0)
  if (lists.length === 0) return null
  const total = lists.reduce((sum, list) => sum + list.value, 0)

  return (
    <Alert className={cn(className)} data-testid="accounting-export-draft-notice">
      <AlertDescription>
        <p className="font-medium text-foreground">{t('accountingExportReadiness.drafts.title', { count: total })}</p>
        <div className="flex flex-wrap gap-x-4">
          {lists.map((list) => (
            <Link
              key={list.count}
              to={`${list.path}?filter_status=DRAFT`}
              className="inline-flex min-h-11 items-center underline underline-offset-4"
            >
              {t(list.label, { count: list.value })}
            </Link>
          ))}
        </div>
      </AlertDescription>
    </Alert>
  )
}
