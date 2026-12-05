import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

/** Page-follow control of the legacy history list (44px touch target). */
export function LegacyHistoryLoadMore({ loading, onLoadMore }: { loading: boolean; onLoadMore: () => void }) {
  const { t } = useTranslation()
  return (
    <Button type='button' variant='outline' className='min-h-11 w-full' disabled={loading} onClick={onLoadMore}>
      {t('legacyHistory.loadMore')}
    </Button>
  )
}
