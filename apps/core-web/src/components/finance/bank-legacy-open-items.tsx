import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Archive, Loader2 } from 'lucide-react'
import type { BankLegacyOpenItem } from '@/api/useBankReconciliation'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency } from '@/lib/format'

function LegacyOpenItemRow({
  item,
  disabled,
  isFiling,
  onFile,
}: {
  item: BankLegacyOpenItem
  disabled: boolean
  isFiling: boolean
  onFile: (item: BankLegacyOpenItem) => void
}) {
  const { t } = useTranslation('finance')
  const parts = [
    t('bankReconciliation.legacy.item', { number: item.docNo }),
    item.customerName,
    t('bankReconciliation.legacy.remaining', { amount: formatCurrency(Number(item.remainingAmount)) }),
  ]
  return (
    <li className="space-y-2" data-legacy-open-item={item.docNo}>
      <p className="break-words font-semibold">{parts.filter(Boolean).join(', ')}.</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Button
          variant="outline"
          size="sm"
          className="max-sm:min-h-11"
          data-action-id={ENTITY_ACTION_IDS.bankTransactionFileLegacy}
          disabled={disabled}
          onClick={() => onFile(item)}
        >
          {isFiling ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Archive className="mr-2 h-4 w-4" aria-hidden="true" />
          )}
          {t('bankReconciliation.legacy.file')}
        </Button>
        <Link
          to={`${APP_ROUTE_PATHS.legacyOpenItems}?search=${encodeURIComponent(item.docNo)}`}
          className="inline-flex items-center font-medium underline underline-offset-2 max-sm:min-h-11"
        >
          {t('bankReconciliation.legacy.open')}
        </Link>
      </div>
    </li>
  )
}

/** AUT-2978: the reference names an open item of the previous system; filing books nothing. */
export function LegacyOpenItemsNotice({
  items,
  disabled,
  isFiling,
  onFile,
}: {
  items: readonly BankLegacyOpenItem[]
  disabled: boolean
  isFiling: boolean
  onFile: (item: BankLegacyOpenItem) => void
}) {
  const { t } = useTranslation('finance')
  if (items.length === 0) return null
  return (
    <div
      className="rounded-md border border-border bg-muted/40 p-3 text-sm text-foreground"
      role="status"
      data-legacy-open-items
    >
      <div className="mb-2 flex items-center gap-2">
        <h2 className="font-semibold">{t('bankReconciliation.legacy.heading')}</h2>
        <InfoHint label={t('bankReconciliation.legacy.infoLabel')}>{t('bankReconciliation.legacy.settlementHint')}</InfoHint>
      </div>
      <ul className="space-y-3">
        {items.map((item) => (
          <LegacyOpenItemRow key={item.id} item={item} disabled={disabled} isFiling={isFiling} onFile={onFile} />
        ))}
      </ul>
    </div>
  )
}
