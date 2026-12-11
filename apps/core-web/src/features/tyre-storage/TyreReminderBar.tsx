import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { TyreSet } from '@/api/tyre-storage'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'

import { TyreSwapReminderDialog } from './TyreSwapReminderDialog'
import { TYRE_REMINDER_MAX_SETS, useTyreReminderSelection } from './use-tyre-reminder-selection'

export type TyreReminderSelection = ReturnType<typeof useTyreReminderSelection>

/** Select-all, count and "Erinnerung senden" above the due groups; the dialog shows the preview first. */
export function TyreReminderBar({ rows, selection }: { rows: TyreSet[]; selection: TyreReminderSelection }) {
  const { t } = useTranslation('inventory')
  const [reminderIds, setReminderIds] = useState<string[] | null>(null)
  const count = selection.selectedIds.length
  const tooMany = count > TYRE_REMINDER_MAX_SETS

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <Checkbox
          checked={selection.allSelected}
          onCheckedChange={(on) => selection.setAll(on === true)}
          aria-label={t('tyreStorage.list.due.reminder.selectAll')}
        />
        {t('tyreStorage.list.due.reminder.selectAll')}
      </label>
      <span className="text-sm text-muted-foreground" aria-live="polite">
        {t('tyreStorage.list.due.reminder.selected', { count })}
      </span>
      <Button className="min-h-11" disabled={count === 0 || tooMany} onClick={() => setReminderIds(selection.selectedIds)}>
        {t('tyreStorage.list.due.reminder.send')}
      </Button>
      {tooMany ? (
        <span className="text-sm text-destructive">
          {t('tyreStorage.list.due.reminder.tooMany', { max: TYRE_REMINDER_MAX_SETS })}
        </span>
      ) : null}
      {reminderIds ? (
        <TyreSwapReminderDialog
          tyreSetIds={reminderIds}
          onClose={() => setReminderIds(null)}
          rows={rows}
          onSent={selection.clear}
        />
      ) : null}
    </div>
  )
}
