import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectiveInvoiceOverview } from '@/api/collective-invoice'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { isTickable } from './collective-invoice-reason'
import { CollectiveOverviewRow } from './CollectiveOverviewRow'
import { OldMonthNotice } from './OldMonthNotice'

type Props = {
  overview: CollectiveInvoiceOverview
  companyId: string
  /** Fingerprints of the rows that are ticked and can be issued. */
  selected: ReadonlySet<string>
  disabled: boolean
  onTick: (fingerprints: readonly string[], ticked: boolean) => void
}

function SelectAll({ overview: { rows }, selected, disabled, onTick }: Omit<Props, 'companyId'>) {
  const { t } = useTranslation('sales')
  const id = useId()
  const tickable = rows.filter(isTickable).map(({ fingerprint }) => fingerprint)
  const allTicked = tickable.length > 0 && selected.size === tickable.length
  return (
    <div className="flex items-center gap-2 pl-3">
      <span className="inline-flex size-11 shrink-0 items-center justify-center">
        <Checkbox
          id={id}
          checked={selected.size > 0 && !allTicked ? 'indeterminate' : allTicked}
          disabled={disabled || tickable.length === 0}
          onCheckedChange={(value) => onTick(tickable, value === true)}
        />
      </span>
      <Label htmlFor={id} className="flex min-h-11 items-center">{t('invoices.collective.overview.selectAll')}</Label>
    </div>
  )
}

/** What counts for several rows, said once above them. */
function Notices({ rows }: Pick<CollectiveInvoiceOverview, 'rows'>) {
  const { t } = useTranslation('sales')
  const hasOldMonth = rows.some((row) => row.vat_may_belong_to_old_month)
  const hasBlocked = rows.some((row) => row.blocked_customers.length > 0)
  return (
    <>
      {hasOldMonth ? <div className="rounded-lg border p-3 text-sm"><OldMonthNotice /></div> : null}
      {hasBlocked ? (
        <div className="flex min-h-11 items-center gap-2 text-sm">
          <span>{t('invoices.collective.overview.blockedHint.label')}</span>
          <InfoHint label={t('invoices.collective.overview.blockedHint.label')}>{t('invoices.collective.overview.blockedHint.text')}</InfoHint>
        </div>
      ) : null}
    </>
  )
}

/** The invoices of one page of the month, one row each. */
export function CollectiveOverviewList({ overview, companyId, selected, disabled, onTick }: Props) {
  const { t } = useTranslation('sales')
  const { rows, month } = overview
  return (
    <div className="space-y-2">
      <p className="text-sm">{t('invoices.collective.overview.groups', { total: overview.group_count })}</p>
      <Notices rows={rows} />
      <SelectAll overview={overview} selected={selected} disabled={disabled} onTick={onTick} />
      <ul aria-label={t('invoices.collective.overview.title')} className="space-y-2">
        {rows.map((row) => (
          <CollectiveOverviewRow
            key={row.fingerprint}
            row={row}
            month={month}
            companyId={companyId}
            ticked={selected.has(row.fingerprint)}
            disabled={disabled}
            onTick={(ticked) => onTick([row.fingerprint], ticked)}
          />
        ))}
      </ul>
    </div>
  )
}
