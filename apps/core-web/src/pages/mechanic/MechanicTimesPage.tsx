import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useHrMe } from '@/api/hr'
import { MyAttendanceSection } from '@/components/hr/MyAttendanceSection'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { PageLoader } from '@/components/ui/PageLoader'
import { MECHANIC_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatLocalDateInZone } from '@/lib/format'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'

function MechanicTimesContent() {
  const { t } = useTranslation('hr')
  const { data: me, error } = useHrMe()

  return (
    <div className='mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-6'>
      <Button asChild variant='ghost' className='min-h-11 gap-2 px-2'>
        <Link to={MECHANIC_ROUTE_PATHS.queue}>
          <ArrowLeft className='h-4 w-4' aria-hidden='true' />
          {t('leave.mechanic.back')}
        </Link>
      </Button>
      <h1 className='text-2xl font-semibold tracking-tight'>{t('clock.myTimes.title')}</h1>
      {me ? (
        <MyAttendanceSection today={formatLocalDateInZone(new Date(), me.timezone)} timezone={me.timezone} />
      ) : error ? (
        <Alert variant='destructive'>
          <AlertTitle>{t('clock.attendanceUnavailable')}</AlertTitle>
          <AlertDescription>{getErrorMessage(error, t('clock.toast.loadTimeClockFailed'))}</AlertDescription>
        </Alert>
      ) : (
        <PageLoader />
      )}
    </div>
  )
}

export default function MechanicTimesPage() {
  const { status, retry } = useLazyNamespaceBundleReady(['hr'])
  if (status === 'loading') return <PageLoader />
  if (status === 'failed') return <LocaleBundleLoadFailed onRetry={retry} />
  return <MechanicTimesContent />
}
