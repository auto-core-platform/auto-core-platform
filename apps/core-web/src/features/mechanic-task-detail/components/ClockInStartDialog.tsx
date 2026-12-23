import { useTranslation } from 'react-i18next'
import { useHrMeClock } from '@/api/hr'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { lockedWhile } from './locked-while'

type ClockInStartDialogProps = {
  open: boolean
  pending: boolean
  savingNotes: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

/**
 * Body of the sheet; mounted only while it is open, so the attendance is read fresh each time.
 * AUT-3004: on booked vacation the reason replaces "Kommen und starten" before anything is tapped. A pause or doctor
 * visit can still be ended. If the attendance cannot be read, the button stays and the server decides.
 */
function ClockInStartBody({ pending, savingNotes, onConfirm }: Pick<ClockInStartDialogProps, 'pending' | 'savingNotes' | 'onConfirm'>) {
  const { t } = useTranslation('workshop')
  const { data: clock, isFetchedAfterMount } = useHrMeClock({ refetchOnMount: 'always' })
  const onLeave = clock?.state === 'CLOCKED_OUT' && clock.leaveBlocksClockIn === true

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{t('mechanic.taskDetail.clockInStart.title')}</AlertDialogTitle>
        <AlertDialogDescription>
          {t(onLeave ? 'mechanic.taskDetail.clockInStart.onLeave' : 'mechanic.taskDetail.clockInStart.message')}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter className="gap-4">
        <AlertDialogCancel className="min-h-11" disabled={savingNotes}>{t('actions.cancel')}</AlertDialogCancel>
        {!onLeave && (
          <Button className="min-h-11" onClick={onConfirm} disabled={pending || !isFetchedAfterMount}>
            {t('mechanic.taskDetail.clockInStart.confirm')}
          </Button>
        )}
      </AlertDialogFooter>
    </>
  )
}

/** AUT-1492: the start was refused because the mechanic is not clocked in; one tap books "Kommen" and starts. */
export function ClockInStartDialog({ open, onOpenChange, ...body }: ClockInStartDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={lockedWhile(body.savingNotes, onOpenChange)}>
      <AlertDialogContent>
        <ClockInStartBody {...body} />
      </AlertDialogContent>
    </AlertDialog>
  )
}
