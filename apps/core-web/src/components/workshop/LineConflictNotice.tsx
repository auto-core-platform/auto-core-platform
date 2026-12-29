import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { formatNumber } from '@/lib/format'
import {
  lineDiscountOf,
  removeTaskLineConflicts,
  useTaskLineConflicts,
  type LineConflict,
  type LineConflictField,
} from '@/lib/task-line-conflicts'
import { formatCurrency } from '@/lib/utils'
import { discountPatch, type DiscountMode } from './line-discount'
import type { TaskLineItem } from './TaskLineItemEditor'
import type { TaskLineUpdates } from './TaskLineRow'

type ValueUpdates = Pick<TaskLineUpdates, 'onQuantity' | 'onUnitPrice' | 'onDiscount' | 'onActualHours'>

const APPLY: Record<LineConflictField, (updates: ValueUpdates, conflict: LineConflict) => void> = {
  qty: (updates, { lineId, mine }) => updates.onQuantity(lineId, mine ?? 0),
  unitPrice: (updates, { lineId, mine }) => updates.onUnitPrice(lineId, mine ?? 0),
  actualHours: (updates, { lineId, mine }) => updates.onActualHours(lineId, mine),
  discount: (updates, { lineId, mine, mode }) => updates.onDiscount(lineId, discountPatch(mode ?? 'PERCENTAGE', mine ?? 0)),
}

function amountText(money: boolean, value: number): string {
  return money ? formatCurrency(value) : formatNumber(value)
}

function discountText(mode: DiscountMode | undefined, value: number): string {
  if (!value) return '–'
  return mode === 'FLAT_AMOUNT' ? formatCurrency(value) : `${formatNumber(value)} %`
}

/** What the line holds now and what was typed, and whether the two differ. */
function compare(conflict: LineConflict, line: TaskLineItem | undefined) {
  const { field, mine, mode } = conflict
  if (field === 'discount') {
    const saved = line ? lineDiscountOf(line) : { mode, value: 0 }
    return {
      differs: saved.value !== mine || (saved.value !== 0 && saved.mode !== mode),
      saved: discountText(saved.mode, saved.value),
      mine: discountText(mode, mine ?? 0),
    }
  }
  const saved = line?.[field] ?? null
  const text = (value: number | null) => (value === null ? '–' : amountText(field === 'unitPrice', value))
  return { differs: saved !== mine, saved: text(saved), mine: text(mine) }
}

/**
 * AUT-4067: after a refused save the field shows what the other person saved; here stands what the user typed,
 * with the choice to save it over that.
 */
export function LineConflictNotice({
  taskId,
  lines,
  updates,
  readOnly = false,
}: {
  taskId: string
  lines: TaskLineItem[]
  updates: ValueUpdates
  /** A locked task offers no choice. */
  readOnly?: boolean
}) {
  const { t } = useTranslation('workshop')
  const conflicts = useTaskLineConflicts(taskId)
  const open = conflicts
    .map((conflict) => {
      const line = lines.find((candidate) => candidate.id === conflict.lineId)
      return { conflict, line, values: compare(conflict, line) }
    })
    .filter(({ line, values }) => !line || values.differs)
  if (readOnly || open.length === 0) return null

  const discard = (conflict: LineConflict) => removeTaskLineConflicts(taskId, [conflict])
  const apply = (conflict: LineConflict) => {
    discard(conflict)
    APPLY[conflict.field](updates, conflict)
  }

  return (
    <ul className="space-y-2">
      {open.map(({ conflict, line, values }) => {
        const field = t(`taskLineEditor.conflict.fields.${conflict.field}`)
        const { saved, mine } = values
        return (
          <li key={`${conflict.lineId}-${conflict.field}`} role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning bg-card px-3 py-2 text-sm">
            <p className="min-w-0 grow basis-56 break-words">
              {line
                ? t('taskLineEditor.conflict.changed', { line: line.description, field, saved, mine })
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
