import { useTranslation } from 'react-i18next'
import { parseEuroToCents } from '@/lib/euro-input'

/** A first rate above 0 turns a free loan into a rental: say once what the company has to check. */
export function LoanerRateHint({ entered, stored }: { entered: string; stored: number | null | undefined }) {
  const { t } = useTranslation('workshop')
  if (stored || !parseEuroToCents(entered)) return null
  return (
    <p role='status' className='w-full text-sm text-muted-foreground'>
      {t('loaner.rateHint')}
    </p>
  )
}
