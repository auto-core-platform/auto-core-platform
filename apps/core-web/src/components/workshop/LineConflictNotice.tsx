import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { formatNumber } from '@/lib/format'
import { removeTaskLineConflicts, useTaskLineConflicts, type LineConflict, type LineConflictField } from '@/lib/task-line-conflicts'
import { formatCurrency } from '@/lib/utils'
import { discountPatch } from './line-discount'
import type { TaskLineItem } from './TaskLineItemEditor'
import type { TaskLineUpdates } from './TaskLineRow'

type ValueUpdates = Pick<TaskLineUpdates, 'onQuantity' | 'onUnitPrice' | 'onDiscount' | 'onActualHours'>

const APPLY: Record<LineConflictField, (updates: ValueUpdates, lineId: string, mine: number) => void> = {
  qty: (updates, lineId, mine) => updates.onQuantity(lineId, mine),
  unitPrice: (updates, lineId, mine) => updates.onUnitPrice(lineId, mine),
  actualHours: (updates, lineId, mine) => updates.onActualHours(lineId, mine),
  lineDiscountPercent: (updates, lineId, mine) => updates.onDiscount(lineId, discountPatch('PERCENTAGE', mine)),
  lineDiscountAmount: (updates, lineId, mine) => updates.onDiscount(lineId, discountPatch('FLAT_AMOUNT', mine)),
}

const MONEY_FIELDS: LineConflictField[] = ['unitPrice', 'lineDiscountAmount']

function valueText(field: LineConflictField, value: number | null): string {
  if (value === null) return '–'
  if (MONEY_FIELDS.includes(field)) return formatCurrency(value)
  return field === 'lineDiscountPercent' ? `${formatNumber(value)} %` : formatNumber(value)
}

/**
 * AUT-4067: after a refused save the field shows what the other person saved; here stands what the user typed,
 * with the choice to save it over that.
 */
export function LineConflictNotice({ taskId, lines, updates }: { taskId: string; lines: TaskLineItem[]; updates: ValueUpdates }) {
  const { t } = useTranslation('workshop')
  const conflicts = useTaskLineConflicts(taskId)
  const open = conflicts
    .map((conflict) => ({ conflict, line: lines.find((line) => line.id === conflict.lineId) }))
    .filter(({ conflict, line }) => !line || (line[conflict.field] ?? null) !== conflict.mine)
  if (open.length === 0) return null

  const discard = (conflict: LineConflict) => removeTaskLineConflicts(taskId, [conflict])
  const apply = (conflict: LineConflict) => {
    discard(conflict)
    APPLY[conflict.field](updates, conflict.lineId, conflict.mine ?? 0)
  }

  return (
    <ul className="space-y-2">
      {open.map(({ conflict, line }) => {
        const field = t(`taskLineEditor.conflict.fields.${conflict.field}`)
        const mine = valueText(conflict.field, conflict.mine)
        return (
          <li key={`${conflict.lineId}-${conflict.field}`} role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning bg-card px-3 py-2 text-sm">
            <p className="min-w-0 grow basis-56 break-words">
              {line
                ? t('taskLineEditor.conflict.changed', { line: line.description, field, saved: valueText(conflict.field, line[conflict.field] ?? null), mine })
                : t('taskLineEditor.conflict.removed', { field, mine })}
            </p>
            {line && (
              <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => apply(conflict)}>
                {t('taskLineEditor.conflict.apply')}
              </Button>
            )}
            <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => discard(conflict)}>
              {t('taskLineEditor.conflict.discard')}
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
