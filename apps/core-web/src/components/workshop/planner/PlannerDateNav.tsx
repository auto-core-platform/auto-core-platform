import * as React from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { addLocalDays, formatLocalDate } from '@/features/workshop/planner/planner-time'
import { plannerNavKeyAction } from '@/features/workshop/planner/planner-nav-keys'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createPlannerNavActions } from '@/features/actions/planner-nav-actions'
import { ACTION_DIALOG_SEARCH_PARAM } from '@/features/actions/use-action-dialog-param'
import { useSearchParams } from 'react-router-dom'
import { useShortcutHandler } from '@/features/shortcuts/shortcut-dispatcher'
import { registerShortcutHelpEntries } from '@/features/shortcuts/shortcut-help-entries'
import type { PlannerViewMode } from './PlannerViewToggle'

type PlannerDateNavProps = {
  anchorDate: string
  viewMode: PlannerViewMode
  timezone: string
  shiftAnchor: (days: number) => void
  setAnchorDate: (date: string) => void
}

/** Prev / next, "Heute" and a date picker for the planner header; T = today, arrows page. */
export function PlannerDateNav({ anchorDate, viewMode, timezone, shiftAnchor, setAnchorDate }: PlannerDateNavProps) {
  const { t } = useTranslation(['workshop', 'common'])
  const step = viewMode === 'day' ? 1 : 7
  const today = formatLocalDate(new Date(), timezone)

  const goToday = () => setAnchorDate(formatLocalDate(new Date(), timezone))

  useShortcutHandler('global', (key, event) => {
    const action = plannerNavKeyAction(key, step, event.target)
    if (action === null) return false
    if (action === 'today') goToday()
    else shiftAnchor(action)
    return true
  })

  React.useEffect(
    () =>
      registerShortcutHelpEntries([
        { id: 'planner.today', keys: ['T'], label: t('common:shortcuts.entries.plannerToday') },
        { id: 'planner.previous', keys: ['←'], label: t('common:shortcuts.entries.plannerPrevious') },
        { id: 'planner.next', keys: ['→'], label: t('common:shortcuts.entries.plannerNext') },
      ]),
    [t],
  )

  // Cmd+K opens the planner with `?action=planner.today|previous|next`: one URL write sets the date and drops the action.
  const [searchParams, setSearchParams] = useSearchParams()
  const actionParam = searchParams.get(ACTION_DIALOG_SEARCH_PARAM)
  const navActions = React.useMemo(() => createPlannerNavActions(t), [t])
  React.useEffect(() => {
    const action = navActions.find((candidate) => candidate.id === actionParam)
    if (!action) return
    let target = anchorDate
    action.run(
      {},
      {
        today: () => {
          target = formatLocalDate(new Date(), timezone)
        },
        page: (direction) => {
          target = addLocalDays(anchorDate, direction * step)
        },
      },
    )
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.delete(ACTION_DIALOG_SEARCH_PARAM)
        next.set('date', target)
        return next
      },
      { replace: true },
    )
  }, [actionParam, navActions, anchorDate, step, timezone, setSearchParams])

  return (
    <>
      <Button
        variant="outline"
        size="icon"
        className="max-md:size-11"
        data-action-id={ENTITY_ACTION_IDS.plannerPrevious}
        onClick={() => shiftAnchor(-step)}
        aria-label={t('planner.page.previous')}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <div className="w-44">
        <DateField
          value={anchorDate}
          onChange={(iso) => iso && setAnchorDate(iso)}
          aria-label={t('planner.page.jumpToDate')}
          data-testid="planner-date-jump"
        />
      </div>
      <Button
        variant="outline"
        size="icon"
        className="max-md:size-11"
        data-action-id={ENTITY_ACTION_IDS.plannerNext}
        onClick={() => shiftAnchor(step)}
        aria-label={t('planner.page.next')}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
      <Button
        variant="outline"
        className="max-md:min-h-11"
        disabled={anchorDate === today}
        data-action-id={ENTITY_ACTION_IDS.plannerToday}
        onClick={goToday}
      >
        {t('planner.page.today')}
      </Button>
    </>
  )
}
