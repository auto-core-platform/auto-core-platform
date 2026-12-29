import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { formatIsoDateOnly } from '@/lib/format'
import type { PlannerMoveMechanicConflict } from '@/features/workshop/planner/planner-mechanic-check'
import type { PlannerMechanicOption } from '@/features/workshop/planner/planner-mechanic-availability'

type Props = {
  conflict: PlannerMoveMechanicConflict | null
  mechanicName: string
  /** Mechanics for the target day; absent ones are not offered. */
  options: PlannerMechanicOption[]
  /** Without assign rights only moving anyway or cancelling is offered. */
  canAssign: boolean
  onChangeMechanic: (mechanicId: string) => void
  onWithoutMechanic: () => void
  onAnyway: () => void
  onCancel: () => void
}

function PlannerMoveMechanicChoices({
  candidates,
  onChange,
}: {
  candidates: PlannerMechanicOption[]
  onChange: (mechanicId: string) => void
}) {
  const { t } = useTranslation('workshop')
  if (candidates.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t('planner.moveMechanic.change')}</p>
      <div className="flex flex-wrap gap-2">
        {candidates.map((option) => (
          <Button
            key={option.id}
            type="button"
            variant="outline"
            className="min-h-11"
            data-testid={`planner-move-mechanic-option-${option.id}`}
            onClick={() => onChange(option.id)}
          >
            {option.name}
          </Button>
        ))}
      </div>
    </div>
  )
}

function conflictQuestion(t: TFunction<'workshop'>, conflict: PlannerMoveMechanicConflict | null) {
  const values = { orderNumber: conflict?.orderNumber ?? '', other: conflict?.overlapOrderNumber ?? '' }
  const suffix = conflict?.durationChange ? 'Duration' : ''
  return conflict?.away
    ? t(`planner.moveMechanic.awayDescription${suffix}`, values)
    : t(`planner.moveMechanic.overlapDescription${suffix}`, values)
}

/** Question after dropping a booking on a day where its mechanic is absent or already booked. */
export function PlannerMoveMechanicDialog({
  conflict,
  mechanicName,
  options,
  canAssign,
  onChangeMechanic,
  onWithoutMechanic,
  onAnyway,
  onCancel,
}: Props) {
  const { t } = useTranslation('workshop')
  const date = conflict ? formatIsoDateOnly(conflict.date) : ''
  const candidates = options.filter((option) => !option.away && option.id !== conflict?.mechanicId)
  return (
    <AlertDialog open={!!conflict} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent data-testid="planner-move-mechanic-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{conflict?.away
              ? t('planner.moveMechanic.awayTitle', { name: mechanicName, date })
              : t('planner.moveMechanic.overlapTitle', { name: mechanicName, date })}</AlertDialogTitle>
          <AlertDialogDescription>{conflictQuestion(t, conflict)}</AlertDialogDescription>
        </AlertDialogHeader>
        <PlannerMoveMechanicChoices candidates={candidates} onChange={onChangeMechanic} />
        <AlertDialogFooter className="gap-2 sm:space-x-0">
          <Button type="button" variant="ghost" className="min-h-11" onClick={onCancel}>
            {t('planner.moveMechanic.cancel')}
          </Button>
          {canAssign && (
          <Button type="button" variant="outline" className="min-h-11" onClick={onWithoutMechanic}>
            {t('planner.moveMechanic.without')}
          </Button>
          )}
          <Button type="button" className="min-h-11" onClick={onAnyway}>
            {t(conflict?.durationChange ? 'planner.moveMechanic.anywayDuration' : 'planner.moveMechanic.anyway')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
