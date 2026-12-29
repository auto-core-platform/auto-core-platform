import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

/** Says that counts are saved on this device, warns when the order moved on, and offers to drop them. */
export function PickDraftNotice({
  isSaved,
  hasOrderChanged,
  isPending,
  onDiscard,
}: {
  isSaved: boolean
  hasOrderChanged: boolean
  isPending: boolean
  onDiscard: () => void
}) {
  const { t } = useTranslation('workshop')
  if (!isSaved) return null
  return (
    <div className='space-y-2'>
      {hasOrderChanged ? (
        <div
          role='alert'
          data-testid='pick-draft-changed'
          className='rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning'
        >
          {t('pick.drawer.draftChanged')}
        </div>
      ) : null}
      <div className='flex items-center justify-between gap-2 text-sm text-muted-foreground'>
        <span>{t('pick.drawer.draftSaved')}</span>
        <Button
          data-action-exempt='ui-state'
          type='button'
          variant='ghost'
          size='sm'
          className='max-md:min-h-11'
          onClick={onDiscard}
          disabled={isPending}
        >
          {t('pick.drawer.discard')}
        </Button>
      </div>
    </div>
  )
}

/** Under a quantity field: counted by a person, or only prefilled. Readable without colour. */
export function PickCountMark({ isCounted, isPrefilled }: { isCounted: boolean; isPrefilled: boolean }) {
  const { t } = useTranslation('workshop')
  if (isCounted) {
    return (
      <div className='mt-1 flex items-center justify-end gap-1 text-xs font-medium' data-testid='pick-line-counted'>
        <Check className='h-3 w-3' aria-hidden='true' />
        {t('pick.drawer.counted')}
      </div>
    )
  }
  if (!isPrefilled) return null
  return <div className='mt-1 text-right text-xs italic text-muted-foreground'>{t('pick.drawer.prefilled')}</div>
}
