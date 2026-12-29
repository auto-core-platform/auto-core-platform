import { useTranslation } from 'react-i18next'
import { WARNING } from '@/components/status/status-class-map'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  bayFitMessage,
  findFreeFittingBay,
  fitsBayRequirement,
  type FittingBayQuery,
} from '@/features/workshop/planner/planner-bay-fit'

type Props = Omit<FittingBayQuery, 'requirement'> & {
  requirement: FittingBayQuery['requirement'] | undefined
  bayId: string
  /** False while the occupancy of the window is unknown: no bay is offered then. */
  occupancyKnown: boolean
  onSwitch: (bayId: string) => void
}

/** Warns, without blocking, that the chosen bay cannot do the appointment type, and offers a free one that can. */
export function PlannerBayFitNote({ requirement, bayId, occupancyKnown, onSwitch, ...query }: Props) {
  const { t } = useTranslation('workshop')
  if (!requirement || fitsBayRequirement(requirement, bayId, query.bays)) return null
  const free = occupancyKnown ? findFreeFittingBay({ ...query, requirement }) : undefined
  return (
    <Alert className={WARNING} data-testid="planner-bay-fit">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        {bayFitMessage(requirement, t)}
        {free && (
          <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => onSwitch(free.id)}>
            {t('planner.bayFit.switch')}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}
