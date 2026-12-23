import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useLoanerBookingsAt, useLoanerFleet, type LoanerVehicle } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { LOANER_VEHICLE_SEARCH_PARAM } from '@/features/actions/loaner-actions'
import { createLoanerHistoryActions } from '@/features/actions/loaner-history-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateTime } from '@/lib/format'
import { whoHadInstant, whoHadIssue } from './loaner-who-had'
import { LoanerWhoHadAnswer } from './LoanerWhoHadAnswer'
import { LoanerWhoHadForm, type LoanerWhoHadQuery } from './LoanerWhoHadForm'

/** The search lives in the URL, so reload, back and a shared link show the same answer. */
function useWhoHadQuery() {
  const [params, setParams] = useSearchParams()
  const query: LoanerWhoHadQuery = {
    vehicleId: params.get(LOANER_VEHICLE_SEARCH_PARAM) ?? '',
    date: params.get('date') ?? '',
    time: params.get('time') ?? '',
  }
  const search = ({ vehicleId, date, time }: LoanerWhoHadQuery) =>
    setParams({ [LOANER_VEHICLE_SEARCH_PARAM]: vehicleId, date, time })
  return { query, search }
}

function useWhoHadResult({ vehicleId, date, time }: LoanerWhoHadQuery) {
  const instant = whoHadInstant(date, time)
  const at = whoHadIssue(vehicleId, instant) ? null : instant
  const result = useLoanerBookingsAt(vehicleId, at)
  return { at, ...result }
}

function WhoHadResult({
  vehicle,
  result,
}: {
  vehicle: LoanerVehicle | undefined
  result: ReturnType<typeof useWhoHadResult>
}) {
  const { t } = useTranslation('workshop')
  const { at, data, isError, isFetching } = result
  if (!at) return null
  if (isError) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('loaner.whoHad.failed')}
      </p>
    )
  }
  if (!data) return isFetching ? <p className='text-sm text-muted-foreground'>{t('loaner.whoHad.loading')}</p> : null
  return (
    <section className='space-y-3' data-testid='loaner-who-had-result' aria-live='polite'>
      <h2 className='text-lg font-medium'>
        {[vehicle?.vehicle?.plate, vehicle?.displayName, formatDateTime(at)].filter(Boolean).join(' · ')}
      </h2>
      {data.data.length === 0 ? (
        <p className='font-medium'>{t('loaner.whoHad.notLent')}</p>
      ) : (
        data.data.map((booking) => <LoanerWhoHadAnswer key={booking.id} bookingId={booking.id} />)
      )}
    </section>
  )
}

export default function LoanerWhoHadPage() {
  const { t } = useTranslation('workshop')
  const { query, search } = useWhoHadQuery()
  const fleet = useLoanerFleet({ includeInactive: true })
  const result = useWhoHadResult(query)
  const access = useActionAccess()
  const actions = useMemo(() => createLoanerHistoryActions(t), [t])
  const vehicle = fleet.data?.data.find((candidate) => candidate.id === query.vehicleId)
  const buttonProps = {
    definitions: actions,
    record: { vehicleId: vehicle?.id ?? null, hasAnswer: Boolean(result.at && result.data) },
    runContext: {},
    access,
    variant: 'outline' as const,
    className: 'min-h-11',
  }

  return (
    <div className='mx-auto max-w-3xl space-y-6 p-4 sm:p-8 print:p-0'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h1 className='text-2xl font-semibold tracking-tight'>{t('loaner.whoHad.title')}</h1>
        <Button variant='outline' className='min-h-11 print:hidden' asChild>
          <Link to={APP_ROUTE_PATHS.workshopLoanerVehicles}>{t('loaner.whoHad.back')}</Link>
        </Button>
      </div>
      {fleet.isError ? (
        <p role='alert' className='text-sm text-destructive'>
          {t('loaner.whoHad.fleetFailed')}
        </p>
      ) : null}
      <LoanerWhoHadForm
        key={`${query.vehicleId}|${query.date}|${query.time}`}
        fleet={fleet.data?.data ?? []}
        initial={query}
        onSearch={search}
      />
      <WhoHadResult vehicle={vehicle} result={result} />
      <div className='flex flex-wrap gap-2 print:hidden'>
        <RegistryActionByIdButton {...buttonProps} actionId={ENTITY_ACTION_IDS.loanerHistoryPrint} />
        <RegistryActionByIdButton {...buttonProps} actionId={ENTITY_ACTION_IDS.loanerHistoryExport} />
      </div>
    </div>
  )
}
