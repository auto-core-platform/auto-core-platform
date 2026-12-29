import { useTranslation } from 'react-i18next'

import { useOverdueLoanerBookings } from '@/api/loaner-vehicles'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { DashboardLinkCard } from '@/components/dashboard/DashboardLinkCard'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** How many loaners of the site are overdue, with the way to them. No card while there is none. */
export function LoanerOverdueDashboardCard() {
  const { t } = useTranslation('workshop')
  const { data, isError, refetch } = useOverdueLoanerBookings()
  const count = data?.data.length ?? 0
  if (!isError && count === 0) return null

  return (
    <DashboardLinkCard to={APP_ROUTE_PATHS.workshopLoanerVehicles} title={t('dashboard.loanerOverdue')}>
      {isError ? (
        <div className='relative z-10'>
          <DashboardCardError compact onRetry={() => void refetch()} />
        </div>
      ) : (
        <span className='text-3xl font-bold text-destructive'>{count}</span>
      )}
    </DashboardLinkCard>
  )
}
