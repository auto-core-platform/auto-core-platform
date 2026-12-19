import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import type { MechanicQueueItem } from '@/api/mechanic'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { MECHANIC_ROUTE_PATHS } from '@/lib/app-route-paths'

type FindingTaskSheetProps = {
  tasks: MechanicQueueItem[]
  onOpenChange: (open: boolean) => void
}

/** Short pick for "+ Befund" when several tasks are open: each entry opens that task with the finding focused. */
export function FindingTaskSheet({ tasks, onOpenChange }: FindingTaskSheetProps) {
  const { t } = useTranslation('nav')

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent side="bottom" aria-describedby={undefined}>
        <SheetHeader className="max-sm:pl-10">
          <SheetTitle>{t('phoneNav.findingPick')}</SheetTitle>
        </SheetHeader>
        <ul className="mt-4 flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
          {tasks.map((task) => (
            <li key={task.taskId}>
              <Link
                to={`${MECHANIC_ROUTE_PATHS.taskDetail.replace(':taskId', task.taskId)}?finding=1`}
                onClick={() => onOpenChange(false)}
                className="flex min-h-11 flex-col justify-center rounded-md border px-3 py-2 text-sm"
              >
                <span className="font-medium">{task.taskTitle}</span>
                <span className="text-muted-foreground">
                  {task.orderNumber}
                  {task.vehicle.plate ? ` · ${task.vehicle.plate}` : ''}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  )
}
