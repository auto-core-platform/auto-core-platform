import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { formatDateTime } from '@/lib/format'
import { useTranslation } from 'react-i18next'
import { useLoanerBooking, useLoanerBookingDamages, getLoanerBookingCustomerLabel, type LoanerBooking } from '@/api/loaner-vehicles'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { useLoanerProtocol } from '@/api/loaner-protocol'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { useActionAccess } from '@/features/actions/use-action-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createLoanerBookingPrintAction,
  LOANER_VEHICLE_SEARCH_PARAM,
} from '@/features/actions/loaner-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import {
  formatFuelPercent,
  formatOdometer,
  LoanerLicenceText,
  LoanerPrintCustomer,
  LoanerPrintDrivers,
  LoanerPrintLetterhead,
  LoanerPrintTerms,
  LoanerPrintVehicle,
} from './loaner-print-sections'
import { LoanerClaimDeadline, LoanerPrintDeductible, LoanerPrintSignatureArea, LoanerPrintSignDialog } from './LoanerPrintProtocol'
import { LoanerPrintDamagePhotos, LoanerPrintKnownDamages, LoanerPrintReturnDamages } from './LoanerPrintDamages'

function getLoanerBookingTitle(booking: LoanerBooking): string | undefined {
  const vehicle = booking.loanerVehicle?.displayName
  const customer = booking.customer ? getLoanerBookingCustomerLabel(booking) : undefined
  return [vehicle, customer].filter(Boolean).join(' · ') || undefined
}

/** Back to the loaner page of the vehicle, and print (a registry action like the protocol entry in Cmd+K). */
function LoanerPrintActions({ booking }: { booking: LoanerBooking }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const printAction = useMemo(() => createLoanerBookingPrintAction(t), [t])
  const backHref = `${APP_ROUTE_PATHS.workshopLoanerVehicles}?${LOANER_VEHICLE_SEARCH_PARAM}=${encodeURIComponent(booking.loanerVehicleId)}`

  return (
    <>
      <Button variant='outline' asChild>
        <Link to={backHref}>{t('loanerPrint.back')}</Link>
      </Button>
      <RegistryActionButton
        action={printAction}
        record={booking}
        runContext={{}}
        access={access}
        variant='default'
        showIcon={false}
        label={t('loanerPrint.print')}
      />
    </>
  )
}

export default function LoanerBookingPrintPage() {
  const { t } = useTranslation('workshop')
  const { id = '' } = useParams<{ id: string }>()
  const { data: booking, isLoading, isError } = useLoanerBooking(id)

  const damages = useLoanerBookingDamages(id)
  const { data: protocol } = useLoanerProtocol(id)

  useDocumentTitle(booking ? getLoanerBookingTitle(booking) : undefined)

  if (isLoading) {
    return <p className='p-8 text-muted-foreground'>{t('loanerPrint.loading')}</p>
  }

  if (isError || !booking) {
    return <p className='p-8 text-destructive'>{t('loanerPrint.notFound')}</p>
  }

  const emDash = t('loanerPrint.emDash')

  return (
    <>
      <style>{`
        @media print {
          .loaner-print-actions { display: none !important; }
          body { background: white; }
        }
      `}</style>
      <div className='mx-auto max-w-3xl space-y-8 p-8 print:space-y-3 print:p-0'>
        <div className='loaner-print-actions flex justify-end gap-2'>
          <LoanerPrintActions booking={booking} />
        </div>

        <LoanerPrintLetterhead booking={booking} />

        <header className='space-y-2 border-b border-border pb-4'>
          <h1 className='text-2xl font-semibold'>{t('loanerPrint.title')}</h1>
          <p className='text-sm text-muted-foreground'>
            {getLoanerBookingTitle(booking)}
          </p>
          <div className='flex flex-wrap items-center gap-2'>
            <StatusBadge status={booking.status} />
            <span className='text-sm'>
              {formatDateTime(booking.plannedFrom)} – {formatDateTime(booking.plannedTo)}
            </span>
          </div>
        </header>

        <LoanerPrintDeductible protocol={protocol} />

        <LoanerPrintVehicle booking={booking} />

        <LoanerPrintCustomer booking={booking} name={getLoanerBookingCustomerLabel(booking)} />
        <LoanerPrintDrivers booking={booking} customerName={getLoanerBookingCustomerLabel(booking)} />
        {booking.workshopOrderId ? (
          <p className='text-sm text-muted-foreground'>
            {t('loanerPrint.workshopOrderLabel')}{' '}
            <Link
              className='inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline print:min-h-0'
              to={`${APP_ROUTE_PATHS.workshopOrders}/${booking.workshopOrderId}`}
            >
              {booking.workshopOrder?.orderNumber ?? t('loanerPrint.workshopOrderOpen')}
            </Link>
          </p>
        ) : null}

        <LoanerPrintTerms booking={booking} protocol={protocol} />

        <section className='grid gap-6 sm:grid-cols-2'>
          <div className='space-y-3 rounded-lg border border-border p-4'>
            <h2 className='text-lg font-medium'>{t('loanerPrint.handover')}</h2>
            <dl className='space-y-2 text-sm'>
              <div className='flex justify-between gap-4'>
                <dt className='text-muted-foreground'>{t('loanerPrint.time')}</dt>
                <dd>
                  {booking.handedOverAt
                    ? formatDateTime(booking.handedOverAt)
                    : emDash}
                </dd>
              </div>
              <div className='flex justify-between gap-4'>
                <dt className='text-muted-foreground'>{t('loanerPrint.odometer')}</dt>
                <dd>{formatOdometer(booking.odometerOut) ?? emDash}</dd>
              </div>
              <div className='flex justify-between gap-4'>
                <dt className='text-muted-foreground'>{t('loanerPrint.fuel')}</dt>
                <dd>{formatFuelPercent(booking.fuelOut) ?? emDash}</dd>
              </div>
              <div className='flex justify-between gap-4'>
                <dt className='text-muted-foreground'>{t('loanerPrint.licenceChecked')}</dt>
                <dd className='text-right'><LoanerLicenceText booking={booking} /></dd>
              </div>
              <LoanerPrintKnownDamages damages={damages} />
              <div>
                <dt className='text-muted-foreground'>{t('loanerPrint.damageNotes')}</dt>
                <dd className='mt-1 whitespace-pre-wrap'>{booking.damageNotesOut || emDash}</dd>
              </div>
            </dl>
            <LoanerPrintSignatureArea booking={booking} protocol={protocol} phase='HANDOVER' />
          </div>

          <div className='space-y-3 rounded-lg border border-border p-4'>
            <h2 className='text-lg font-medium'>{t('loanerPrint.return')}</h2>
            <dl className='space-y-2 text-sm'>
              <div className='flex justify-between gap-4'>
                <dt className='text-muted-foreground'>{t('loanerPrint.time')}</dt>
                <dd>
                  {booking.returnedAt ? formatDateTime(booking.returnedAt) : emDash}
                </dd>
              </div>
              <div className='flex justify-between gap-4'>
                <dt className='text-muted-foreground'>{t('loanerPrint.odometer')}</dt>
                <dd>{formatOdometer(booking.odometerIn) ?? emDash}</dd>
              </div>
              <div className='flex justify-between gap-4'>
                <dt className='text-muted-foreground'>{t('loanerPrint.fuel')}</dt>
                <dd>{formatFuelPercent(booking.fuelIn) ?? emDash}</dd>
              </div>
              <LoanerPrintReturnDamages damages={damages} returned={Boolean(booking.returnedAt)} />
              <LoanerClaimDeadline booking={booking} />
              <div>
                <dt className='text-muted-foreground'>{t('loanerPrint.damageNotes')}</dt>
                <dd className='mt-1 whitespace-pre-wrap'>{booking.damageNotesIn || emDash}</dd>
              </div>
            </dl>
            <LoanerPrintSignatureArea booking={booking} protocol={protocol} phase='RETURN' />
          </div>
        </section>

        <LoanerPrintDamagePhotos damages={damages} />
        <LoanerPrintSignDialog booking={booking} protocol={protocol} />

        {booking.notes ? (
          <section className='space-y-2'>
            <h2 className='text-lg font-medium'>{t('loanerPrint.bookingNotes')}</h2>
            <p className='whitespace-pre-wrap text-sm'>{booking.notes}</p>
          </section>
        ) : null}
      </div>
    </>
  )
}
