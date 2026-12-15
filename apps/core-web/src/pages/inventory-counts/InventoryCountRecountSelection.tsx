import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { InventoryCountLine } from '@/api/inventory-counts'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { getErrorMessage } from '@/lib/error-utils'
import { lineDifference } from './inventory-count-logic'

/** Lines a reviewer can still send back: not yet flagged for a recount. */
function isRecountable(line: InventoryCountLine): boolean {
  return !line.recountRequested
}

/** Lines with a counted difference that are not flagged yet (the bulk "select all differences" target). */
function recountableDifferences(lines: readonly InventoryCountLine[]): string[] {
  return lines.filter((line) => isRecountable(line) && (lineDifference(line) ?? 0) !== 0).map((line) => line.id)
}

/** Selection of lines to send back in one step; ids of lines that are gone or already flagged drop out. */
export function useRecountSelection(lines: readonly InventoryCountLine[]) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const valid = new Set(lines.filter(isRecountable).map((line) => line.id))
  const selected = [...chosen].filter((id) => valid.has(id))
  const toggle = (lineId: string, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current)
      if (on) next.add(lineId)
      else next.delete(lineId)
      return next
    })
  return { selected, isSelected: (lineId: string) => chosen.has(lineId), toggle, setAll: (ids: string[]) => setChosen(new Set(ids)), clear: () => setChosen(new Set()) }
}

export type RecountSelection = ReturnType<typeof useRecountSelection>

export function RecountCheckbox({ line, selection }: { line: InventoryCountLine; selection: RecountSelection }) {
  const { t } = useTranslation('inventory')
  if (!isRecountable(line)) return null
  return (
    <span className="inline-flex min-h-11 min-w-11 items-center justify-center" data-testid="inventory-count-recount-select-target">
      <Checkbox
        checked={selection.isSelected(line.id)}
        onCheckedChange={(next) => selection.toggle(line.id, next === true)}
        aria-label={t('inventoryCounts.detail.selectLine', { sku: line.sku, location: line.locationCode })}
        data-testid="inventory-count-recount-select"
      />
    </span>
  )
}

/** One bulk action for the whole count: select lines (or all differences), then send them back together. */
export function RecountSelectionBar({
  lines,
  selection,
  visible,
  onRequestRecount,
  disabled,
}: {
  lines: readonly InventoryCountLine[]
  selection: RecountSelection
  visible: boolean
  onRequestRecount: (lineIds: string[]) => Promise<unknown>
  disabled: boolean
}) {
  const { t } = useTranslation('inventory')
  const reasonId = useId()
  const count = selection.selected.length
  const reason = count === 0 ? t('inventoryCounts.detail.recountSelectHint') : null
  const submit = () => {
    onRequestRecount(selection.selected).then(selection.clear, (error: unknown) => {
      toast.error(getErrorMessage(error, t('inventoryCounts.errors.recountFailed')))
    })
  }
  if (!visible) return null
  return (
    <div className="space-y-1" data-testid="inventory-count-recount-bar">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" className="min-h-11" onClick={() => selection.setAll(recountableDifferences(lines))}>
          {t('inventoryCounts.detail.selectDifferences')}
        </Button>
        {count > 0 ? (
          <Button type="button" variant="ghost" className="min-h-11" onClick={selection.clear}>
            {t('inventoryCounts.detail.clearSelection')}
          </Button>
        ) : null}
        <Button
          type="button"
          className="min-h-11"
          disabled={disabled || count === 0}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          onClick={submit}
          data-testid="inventory-count-recount-selected"
        >
          {count === 0 ? t('inventoryCounts.detail.recountSelectedNone') : t('inventoryCounts.detail.recountSelected', { count })}
        </Button>
      </div>
      <DisabledReason id={reasonId} reason={reason} />
    </div>
  )
}
