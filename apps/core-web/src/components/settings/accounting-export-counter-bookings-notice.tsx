import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'

/** Preview block: counter bookings whose document was not found in its delivered file (AUT-4888). */
export function CounterBookingsNotice({ numbers }: { numbers?: readonly string[] }) {
  const { t } = useTranslation('settings')
  if (!numbers?.length) return null
  return (
    <Alert data-testid="accounting-export-counter-bookings">
      <AlertDescription className="break-words">
        {t('accountingExport.preview.counterBookings', {
          count: numbers.length,
          numbers: numbers.join(', '),
          interpolation: { escapeValue: false },
        })}
      </AlertDescription>
    </Alert>
  )
}
