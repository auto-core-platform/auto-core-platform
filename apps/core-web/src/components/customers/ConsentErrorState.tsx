import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { translateApiError } from '@/api/api-error'

export function ConsentErrorState({
  error,
  onRetry,
}: {
  error: unknown
  onRetry: () => void
}) {
  const { t: tCommon } = useTranslation('common')
  const message = translateApiError(error)

  return (
    <div role='alert' className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
      <p className='text-sm text-destructive'>{message}</p>
      <Button type='button' variant='outline' onClick={onRetry}>
        {tCommon('actions.retry')}
      </Button>
    </div>
  )
}
