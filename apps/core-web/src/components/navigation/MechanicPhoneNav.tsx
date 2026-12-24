import { useState } from 'react'
import { CircleDot, ClipboardList, Clock, Search, Warehouse } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { matchPath, useLocation, useNavigate } from 'react-router-dom'

import { useAuthSession } from '@/api/auth-session'
import { useMechanicQueue, type MechanicQueueItem } from '@/api/mechanic'
import { useTyrePrepareEnabled } from '@/api/tyre-prepare'
import { APP_ROUTE_PATHS, MECHANIC_ROUTE_PATHS } from '@/lib/app-route-paths'
import { FindingTaskSheet } from './FindingTaskSheet'
import { PhoneBottomNav } from './PhoneBottomNav'
import { PhonePunchSheet } from './PhonePunchSheet'

/** The task shown, else the only open task; with several open tasks the mechanic picks one (`FindingTaskSheet`). */
function getFindingTarget(tasks: MechanicQueueItem[], shownTaskId: string | undefined) {
  const open = tasks.filter((task) => task.taskStatus !== 'DONE')
  const taskId = shownTaskId ?? (open.length === 1 ? open[0].taskId : undefined)
  return { taskId, open, hasTask: Boolean(shownTaskId) || open.length > 0 }
}

/**
 * Bottom bar of the mechanic shell: My tasks, Punch (time clock sheet), + Befund (opens the finding of a task, see
 * `getFindingTarget`), the tyre storage search and Search (the Cmd+K palette).
 */
export function MechanicPhoneNav({ onOpenSearch, onSignOut }: { onOpenSearch: () => void; onSignOut: () => void }) {
  const { t } = useTranslation('nav')
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [punchOpen, setPunchOpen] = useState(false)
  const [pickOpen, setPickOpen] = useState(false)
  // The queue is per site; a session without one would only get a 422 (AUT-3224).
  const hasNoSite = useAuthSession().data?.activeSiteId === null
  const { data: queue } = useMechanicQueue({ enabled: !hasNoSite })
  const tyrePrepareEnabled = useTyrePrepareEnabled()
  const finding = getFindingTarget(queue?.data ?? [], matchPath(MECHANIC_ROUTE_PATHS.taskDetail, pathname)?.params.taskId)
  const openFinding = () => {
    if (!finding.taskId) return setPickOpen(true)
    navigate(`${MECHANIC_ROUTE_PATHS.taskDetail.replace(':taskId', finding.taskId)}?finding=1`)
  }

  return (
    <>
      <PhoneBottomNav
        alwaysVisible
        start={[
          {
            id: 'my-tasks',
            label: t('phoneNav.myTasks'),
            icon: ClipboardList,
            to: MECHANIC_ROUTE_PATHS.queue,
            active: pathname === MECHANIC_ROUTE_PATHS.queue,
          },
          { id: 'punch', label: t('phoneNav.punch'), icon: Clock, onSelect: () => setPunchOpen(true) },
          ...(tyrePrepareEnabled
            ? [
                {
                  id: 'tyre-prepare',
                  label: t('phoneNav.tyrePrepare'),
                  icon: CircleDot,
                  to: APP_ROUTE_PATHS.tyreStoragePrepare,
                  active: pathname === APP_ROUTE_PATHS.tyreStoragePrepare,
                },
              ]
            : []),
        ]}
        create={{
          label: t('phoneNav.finding'),
          ariaLabel: finding.hasTask ? undefined : t('phoneNav.findingNoTask'),
          showLabel: true,
          disabled: !finding.hasTask,
          onSelect: openFinding,
        }}
        end={[
          {
            id: 'tyre-storage',
            label: t('phoneNav.tyreStorage'),
            icon: Warehouse,
            to: APP_ROUTE_PATHS.tyreStorage,
            active: pathname === APP_ROUTE_PATHS.tyreStorage,
          },
          { id: 'search', label: t('phoneNav.search'), icon: Search, onSelect: onOpenSearch },
        ]}
      />
      {pickOpen ? <FindingTaskSheet tasks={finding.open} onOpenChange={setPickOpen} /> : null}
      {punchOpen ? <PhonePunchSheet open onOpenChange={setPunchOpen} onSignOut={onSignOut} /> : null}
    </>
  )
}
