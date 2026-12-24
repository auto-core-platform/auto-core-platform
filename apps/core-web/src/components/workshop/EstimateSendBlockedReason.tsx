import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'

/** The reason line under a blocked send button, with a jump to the invalid field. */
export function EstimateSendBlockedReason({
  id,
  reason,
  onJump,
}: {
  id: string
  reason: string | null
  /** Offered when a field has to be fixed. */
  onJump?: () => void
}) {
  const { t } = useTranslation('workshop')
  if (!reason) return null
  return (
    <div className='flex flex-wrap items-center gap-x-2'>
      <DisabledReason id={id} reason={reason} />
      {onJump && (
        <Button type='button' variant='link' className='min-h-11 min-w-11 px-1' onClick={onJump} data-action-exempt='ui-state'>
          {t('estimateSend.blocked.goToField')}
        </Button>
      )}
    </div>
  )
}
