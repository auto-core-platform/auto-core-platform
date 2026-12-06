import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import type { BoardHandoverMode } from './workshop-board-handover'

export interface BoardHandoverRequest {
  fromName: string | null
  toName: string
  taskTitles: string[]
}

export function BoardHandoverDialog({
  request,
  onConfirm,
  onCancel,
}: {
  request: BoardHandoverRequest | null
  onConfirm: (mode: BoardHandoverMode) => void
  onCancel: () => void
}) {
  const { t } = useTranslation('workshop')
  const tasks = request?.taskTitles.join(', ') ?? ''

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent data-testid="board-handover-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('board.handover.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(tasks ? 'board.handover.description' : 'board.handover.descriptionNoTask', {
              from: request?.fromName ?? t('board.handover.previousMechanic'),
              to: request?.toName ?? '',
              tasks,
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:flex-wrap">
          <AlertDialogCancel className="min-h-11" data-testid="board-handover-cancel">
            {t('board.handover.cancel')}
          </AlertDialogCancel>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            data-testid="board-handover-open-only"
            onClick={() => onConfirm('OPEN_TASKS_ONLY')}
          >
            {t('board.handover.openOnly')}
          </Button>
          <Button
            type="button"
            className="min-h-11"
            data-testid="board-handover-all"
            onClick={() => onConfirm('ALL')}
          >
            {t('board.handover.all')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
