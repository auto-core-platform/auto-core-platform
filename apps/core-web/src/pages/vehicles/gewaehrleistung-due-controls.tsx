import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { GewaehrleistungDueWindow } from '@/api/vehicle-stock'
import { FollowUpDialog } from '@/components/follow-up/FollowUpDialog'
import type { DueRow } from './gewaehrleistung-due-rows'

export const DUE_WINDOWS: readonly GewaehrleistungDueWindow[] = [30, 60, 90, 'expired']
export type DueWindow = GewaehrleistungDueWindow

const DEFAULT_WINDOW: DueWindow = 30

/** Unknown or hand-edited values (`?days=45`) fall back to the default window instead of reaching the API. */
function parseWindow(value: string | null): DueWindow {
  return DUE_WINDOWS.find((window) => String(window) === value) ?? DEFAULT_WINDOW
}

/** Due window kept in `?days=`, so Back, reload and shared links keep it. The default stays out of the URL. */
export function useDueWindowParam(): [DueWindow, (value: DueWindow) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const windowDays = parseWindow(searchParams.get('days'))
  const setWindowDays = useCallback(
    (value: DueWindow) =>
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (value === DEFAULT_WINDOW) next.delete('days')
          else next.set('days', String(value))
          return next
        },
        { replace: true },
      ),
    [setSearchParams],
  )
  return [windowDays, setWindowDays]
}

function windowOptionLabel(t: TFunction<'vehicles'>, window: DueWindow) {
  return window === 'expired' ? t('gewaehrleistungDue.windowExpired') : t('gewaehrleistungDue.windowDays', { count: window })
}

/** Empty-state text of the chosen window. */
export function dueEmptyKey(window: DueWindow) {
  return window === 'expired' ? 'gewaehrleistungDue.emptyExpired' : 'gewaehrleistungDue.empty'
}

export function WindowSelect({ value, onChange }: { value: DueWindow; onChange: (value: DueWindow) => void }) {
  const { t } = useTranslation('vehicles')
  return (
    <label className="block max-w-xs space-y-1 text-sm">
      <span>{t('gewaehrleistungDue.windowLabel')}</span>
      <select
        aria-label={t('gewaehrleistungDue.windowAria')}
        className="h-10 w-full rounded-md border bg-background px-3 text-base md:text-sm"
        value={value}
        onChange={(event) => onChange(parseWindow(event.target.value))}
      >
        {DUE_WINDOWS.map((days) => (
          <option key={days} value={days}>
            {windowOptionLabel(t, days)}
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
      caseLabel={`${row.vehicle} · ${row.vehicleDetail}`}
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    />
  )
}
