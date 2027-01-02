import { useTranslation } from 'react-i18next'
import { useWorkshopFreeSlots } from '@/api/workshop-free-slots'
import { WithdrawalStartNote } from '@/components/workshop/WithdrawalStartNote'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { slotSearchMinutes } from '@/features/workshop/intake-undo'
import { formatDateTime } from '@/lib/format'
import type { useIntakeUndo } from '../hooks/useIntakeUndo'

type IntakeSlotDialogProps = {
  undo: ReturnType<typeof useIntakeUndo>
  start?: string | null
  end?: string | null
}

/** AUT-3915: the old time is taken, so the take-back asks for a new one. */
export function IntakeSlotDialog({ undo, start, end }: IntakeSlotDialogProps) {
  const { t } = useTranslation('workshop')
  const search = undo.slotTaken ? { durationMinutes: slotSearchMinutes(start, end), orderId: undo.orderId } : null
  const { data, isLoading, isError } = useWorkshopFreeSlots(search)

  return (
    <Dialog open={undo.slotTaken} onOpenChange={(open) => !open && undo.close()}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('intakeUndo.slotTitle')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-2">
          <p role="alert" className="text-sm">{t('intakeUndo.slotTaken')}</p>
          {isLoading ? <p className="text-sm text-muted-foreground">{t('intakeUndo.slotsLoading')}</p> : null}
          {isError ? <p className="text-sm text-destructive">{t('intakeUndo.slotsError')}</p> : null}
          <WithdrawalStartNote date={data?.earliestStartDate} />
          {data && data.slots.length === 0 ? <p className="text-sm text-muted-foreground">{t('intakeUndo.slotsEmpty')}</p> : null}
          {data?.slots.map((slot) => (
            <Button
              key={`${slot.bayId}-${slot.startAt}`}
              type="button"
              variant="outline"
              className="h-auto min-h-11 w-full justify-start whitespace-normal text-left"
              disabled={undo.isPending}
              data-action-id={ENTITY_ACTION_IDS.workOrderIntakeUndo}
              onClick={() => void undo.undoTo({ bayId: slot.bayId, startAt: slot.startAt, endAt: slot.endAt })}
            >
              {formatDateTime(slot.startAt)} · {slot.bayName}
            </Button>
          ))}
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
