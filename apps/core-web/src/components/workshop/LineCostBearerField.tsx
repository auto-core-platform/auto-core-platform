import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { isLegacyOwner } from '@/access/legacy-roles'
import { useAuthSession } from '@/api/auth-session'
import type { CostBearer } from '@/api/types'
import { useFinanceSettings } from '@/api/useFinance'
import { Input } from '@/components/ui/input'
import { TASK_COST_BEARERS } from '@/features/actions/task-cost-bearer-actions'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { formatCurrency } from '@/lib/utils'
import { formatLineNumberText } from './line-number-input'
import { customerSharePatch, lineBearerPatch, parseSharePct, splitLineNet, takesCustomerShare, type LineBearerPatch } from './line-cost-split'
import type { TaskLineItem } from './TaskLineItemEditor'

interface LineCostBearerProps {
  item: TaskLineItem
  taskBearer: CostBearer
  lineName: string
  onChange: (patch: LineBearerPatch) => void
}

/** AUT-4062: who pays this line; with split invoicing off it says so and where to switch it on. */
export function LineCostBearerField(props: LineCostBearerProps) {
  const { data: settings } = useFinanceSettings()
  // A deduction is the customer's, and a core or deposit line follows its part.
  if (!settings || props.item.deductionReason || props.item.linkedLineId) return null
  return settings.split_invoicing_enabled ? <SplitFields {...props} /> : <SplitOffNote />
}

function SplitOffNote() {
  const { t } = useTranslation('workshop')
  // Only an owner can switch it on, as the settings page says.
  const canSwitchOn = isLegacyOwner(useAuthSession().data?.activeRole)
  return (
    <p className="flex min-h-11 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span>{t('taskLineEditor.bearer.off')}</span>
      {canSwitchOn ? (
        <Link to="/settings/finance" className="inline-flex min-h-11 items-center underline underline-offset-4">
          {t('taskLineEditor.bearer.settings')}
        </Link>
      ) : (
        <span>{t('taskLineEditor.bearer.ownerOnly')}</span>
      )}
    </p>
  )
}

function SplitFields({ item, taskBearer, lineName, onChange }: LineCostBearerProps) {
  const { t } = useTranslation(['workshop', 'enums'])
  const id = useId()
  const bearer = item.costBearer ?? taskBearer
  const saved = item.customerSharePct ? formatLineNumberText(item.customerSharePct) : ''
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-2 text-xs text-muted-foreground">
      <div className="flex min-h-11 items-center gap-2">
        <label htmlFor={id}>{t('workshop:taskLineEditor.bearer.label')}</label>
        <select
          id={id}
          className={`${mobileNativeSelectClass} min-h-11 w-auto pointer-fine:h-8 pointer-fine:min-h-8 pointer-fine:py-0`}
          aria-label={t('workshop:taskLineEditor.bearer.aria', { name: lineName })}
          value={bearer}
          onChange={(event) => onChange(lineBearerPatch(event.target.value as CostBearer, taskBearer, item.customerSharePct ?? null))}
        >
          {TASK_COST_BEARERS.map((option) => (
            <option key={option} value={option}>
              {t(`enums:costBearer.${option}`)}
            </option>
          ))}
        </select>
      </div>
      {takesCustomerShare(bearer) ? (
        <ShareField
          // A new saved value or bearer starts the field again.
          key={`${bearer}:${saved}`}
          item={item}
          bearer={bearer}
          saved={saved}
          lineName={lineName}
          onCommit={(share) => onChange(customerSharePatch(bearer, taskBearer, share))}
        />
      ) : null}
    </div>
  )
}

/** "Kunde zahlt %" with the amounts of both payers next to it while typing. */
function ShareField({
  item,
  bearer,
  saved,
  lineName,
  onCommit,
}: {
  item: TaskLineItem
  bearer: CostBearer
  saved: string
  lineName: string
  onCommit: (share: number | null) => void
}) {
  const { t } = useTranslation(['workshop', 'enums'])
  const id = useId()
  const errorId = useId()
  const [text, setText] = useState(saved)
  const share = parseSharePct(text)
  const invalid = share === undefined
  const amounts = splitLineNet(item, share ?? 0)
  const commit = () => {
    if (share !== undefined && (share ?? 0) !== (item.customerSharePct ?? 0)) onCommit(share)
  }
  return (
    <div className="space-y-1">
      <div className="flex min-h-11 flex-wrap items-center gap-2">
        <label htmlFor={id}>{t('workshop:taskLineEditor.bearer.share')}</label>
        <Input
          id={id}
          inputMode="decimal"
          className="h-11 w-20 sm:h-8"
          aria-label={t('workshop:taskLineEditor.bearer.shareAria', { name: lineName })}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
        />
        {!invalid && (
          <span className="tabular-nums text-foreground" data-testid={`line-split-${item.id}`}>
            {t('workshop:taskLineEditor.bearer.split', {
              customer: formatCurrency(amounts.customer),
              bearer: t(`enums:costBearer.${share ? 'GOODWILL' : bearer}`),
              other: formatCurrency(amounts.other),
            })}
          </span>
        )}
      </div>
      {invalid && (
        <p id={errorId} role="alert" className="text-destructive">
          {t('workshop:taskLineEditor.bearer.shareError')}
        </p>
      )}
      {bearer === 'WARRANTY' && <p>{t('workshop:taskLineEditor.bearer.asGoodwill')}</p>}
    </div>
  )
}

/** The mark under the description of a line that another payer than the task's takes a part of. */
export function LineBearerMark({ item, taskBearer }: { item: TaskLineItem; taskBearer: CostBearer }) {
  const { t } = useTranslation(['workshop', 'enums'])
  const own = item.costBearer && item.costBearer !== taskBearer
  if (!own && !item.customerSharePct) return null
  return (
    <span data-testid={`line-bearer-${item.id}`}>
      {t(`enums:costBearer.${item.costBearer ?? taskBearer}`)}
      {item.customerSharePct
        ? ` · ${t('workshop:taskLineEditor.bearer.mark', { percent: formatLineNumberText(item.customerSharePct) })}`
        : ''}
    </span>
  )
}
