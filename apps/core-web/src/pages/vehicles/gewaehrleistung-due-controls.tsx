import { useTranslation } from 'react-i18next'
import { FollowUpDialog } from '@/components/follow-up/FollowUpDialog'
import type { DueRow } from './gewaehrleistung-due-rows'

export const DUE_WINDOWS = [30, 60, 90] as const
export type DueWindow = (typeof DUE_WINDOWS)[number]

export function WindowSelect({ value, onChange }: { value: DueWindow; onChange: (value: DueWindow) => void }) {
  const { t } = useTranslation('vehicles')
  return (
    <label className="block max-w-xs space-y-1 text-sm">
      <span>{t('gewaehrleistungDue.windowLabel')}</span>
      <select
        aria-label={t('gewaehrleistungDue.windowAria')}
        className="h-10 w-full rounded-md border bg-background px-3 text-base md:text-sm"
        value={value}
        onChange={(event) => onChange(Number(event.target.value) as DueWindow)}
      >
        {DUE_WINDOWS.map((days) => (
          <option key={days} value={days}>
            {t('gewaehrleistungDue.windowDays', { count: days })}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Follow-up dialog of the chosen row; nothing is rendered without one. */
export function FollowUpRowDialog({ row, onClose }: { row: DueRow | null; onClose: () => void }) {
  if (!row) return null
  return (
    <FollowUpDialog
      subjectType="GEWAEHRLEISTUNG_SALE"
      subjectId={row.id}
      caseLabel={row.vehicle}
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    />
  )
}

/** Load error of the unpaged list; the infinite list shows its own error state. */
export function DueLoadError({ listState }: { listState: { infinite: boolean; isError?: boolean } }) {
  const { t } = useTranslation('vehicles')
  if (listState.infinite || !listState.isError) return null
  return <p role="alert">{t('gewaehrleistungDue.loadError')}</p>
}
