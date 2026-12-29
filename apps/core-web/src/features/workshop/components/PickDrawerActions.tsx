import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PickWaiting } from '@/features/workshop/use-pick-waiting'

const PICK_WAITING_NOTICE_ID = 'pick-waiting-notice'

type PickDrawerActionsProps = {
  waiting: PickWaiting
  isSending: boolean
  isConfirmDisabled: boolean
  onClose: () => void
}

/**
 * Cancel and confirm of the pick drawer. AUT-4083: while the confirmed pick waits for the network, the notice under
 * them says so and its "Abbrechen" takes the booking back instead of closing the drawer.
 */
export function PickDrawerActions({ waiting, isSending, isConfirmDisabled, onClose }: PickDrawerActionsProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className='flex w-full flex-col gap-2 sm:w-auto sm:max-w-xs sm:shrink-0'>
      <div className='flex flex-wrap items-center gap-2 sm:justify-end'>
        {waiting.isWaiting ? null : (
          <Button
            data-action-exempt="ui-state"
            type='button'
            variant='outline'
            className='max-md:min-h-11'
            onClick={onClose}
            disabled={isSending}
          >
            {t('pick.drawer.cancel')}
          </Button>
        )}
        <Button
          type='submit'
          className='max-md:min-h-11'
          disabled={isConfirmDisabled}
          aria-describedby={waiting.isWaiting ? PICK_WAITING_NOTICE_ID : undefined}
        >
          {isSending ? <Loader2 className='mr-2 h-4 w-4 animate-spin' /> : null}
          {t('pick.drawer.confirm')}
        </Button>
      </div>
      {waiting.isWaiting ? (
        <div className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning bg-card px-3 py-2 text-sm font-medium text-warning'>
          <p id={PICK_WAITING_NOTICE_ID} role='status'>
            {t('pick.drawer.waitingForNetwork')}
          </p>
          <Button data-action-exempt='ui-state' type='button' variant='outline' className='max-md:min-h-11' onClick={waiting.cancel}>
            {t('pick.drawer.cancel')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
