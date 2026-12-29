import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDate, formatOdometerKm, formatPercent } from '@/lib/format'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import type { LoanerProtocol } from '@/api/loaner-protocol'
import { LoanerTermsText } from './loaner-terms-summary'
import { formatAgreedDailyRate } from './loaner-return-cost'

type Booking = LoanerBooking

export function joinParts(parts: Array<string | null | undefined>, separator = ', '): string {
  return parts.filter((part): part is string => Boolean(part && part.trim())).join(separator)
}

export function formatFuelPercent(value: number | null | undefined): string | null {
  return value == null ? null : formatPercent(value, { maximumFractionDigits: 0 })
}

export function formatOdometer(value: number | null | undefined): string | null {
  return value == null ? null : formatOdometerKm(value)
}

export function PrintRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className='flex justify-between gap-4'>
      <dt className='text-muted-foreground'>{label}</dt>
      <dd className='text-right'>{children}</dd>
    </div>
  )
}

/** Operator header: legal entity name and address of the site that owns the loaner. */
export function LoanerPrintLetterhead({ booking }: { booking: Booking }) {
  const entity = booking.loanerVehicle?.legalEntity
  if (!entity) return null
  const cityLine = joinParts([entity.addressZip, entity.addressCity], ' ')
  const contact = joinParts([entity.phone, entity.email], ' · ')
  return (
    <div data-testid='loaner-print-letterhead' className='space-y-0.5 text-sm'>
      <p className='text-lg font-semibold'>{entity.name}</p>
      {joinParts([entity.addressStreet, entity.addressLine2]) ? (
        <p>{joinParts([entity.addressStreet, entity.addressLine2])}</p>
      ) : null}
      {cityLine ? <p>{cityLine}</p> : null}
      {contact ? <p className='text-muted-foreground'>{contact}</p> : null}
    </div>
  )
}

export function LoanerPrintVehicle({ booking }: { booking: Booking }) {
  const { t } = useTranslation('workshop')
  const loaner = booking.loanerVehicle
  const vehicle = loaner?.vehicle
  const emDash = t('loanerPrint.emDash')
  return (
    <section className='space-y-2'>
      <h2 className='text-lg font-medium'>{t('loanerPrint.loanerSection')}</h2>
      <p className='font-medium'>
        {joinParts([vehicle?.make, vehicle?.model], ' ') || loaner?.displayName || booking.loanerVehicleId}
      </p>
      <dl className='space-y-1 text-sm'>
        <PrintRow label={t('loanerPrint.plate')}>{vehicle?.plate || emDash}</PrintRow>
        <PrintRow label={t('loanerPrint.vin')}>{vehicle?.vin || emDash}</PrintRow>
      </dl>
    </section>
  )
}

export function LoanerPrintCustomer({ booking, name }: { booking: Booking; name: string }) {
  const { t } = useTranslation('workshop')
  const customer = booking.customer
  const emDash = t('loanerPrint.emDash')
  const address = joinParts([
    customer?.addressStreet,
    joinParts([customer?.addressZip, customer?.addressCity], ' '),
  ])
  return (
    <section className='space-y-2'>
      <h2 className='text-lg font-medium'>{t('loanerPrint.customerSection')}</h2>
      <p className='font-medium'>{name}</p>
      <dl className='space-y-1 text-sm'>
        <PrintRow label={t('loanerPrint.address')}>{address || emDash}</PrintRow>
        <PrintRow label={t('loanerPrint.phone')}>{customer?.phone || emDash}</PrintRow>
      </dl>
    </section>
  )
}

/** Rate and conditions without approved terms: insurance note plus the standard fuel rule. */
function LoanerPrintStandardTerms({ booking }: { booking: Booking }) {
  const { t } = useTranslation('workshop')
  const loaner = booking.loanerVehicle
  return (
    <>
      <dl className='space-y-1 text-sm'>
        <PrintRow label={t('loanerPrint.dailyRate')}>
          {formatAgreedDailyRate(booking.dailyRateCents, { none: t('loanerPrint.emDash'), free: t('loaner.cost.free') })}
        </PrintRow>
      </dl>
      <ul className='list-disc space-y-1 pl-5 text-sm'>
        <li>{t('loanerPrint.termsFuel')}</li>
        {loaner?.insuranceNote ? <li>{loaner.insuranceNote}</li> : null}
      </ul>
    </>
  )
}

export function LoanerPrintTerms({ booking, protocol }: { booking: Booking; protocol?: LoanerProtocol }) {
  const { t } = useTranslation('workshop')
  const terms = protocol?.terms
  return (
    <section className='space-y-2' data-testid='loaner-print-terms'>
      <h2 className='text-lg font-medium'>{t('loanerPrint.termsSection')}</h2>
      {terms ? <LoanerTermsText terms={terms} /> : <LoanerPrintStandardTerms booking={booking} />}
      {protocol && !terms ? (
        <p className='text-sm text-muted-foreground print:hidden'>{t('loanerProtocol.noTerms')}</p>
      ) : null}
    </section>
  )
}

export function LoanerPrintSignature({ label }: { label: string }) {
  const { t } = useTranslation('workshop')
  return (
    <div className='mt-8 border-t border-dashed border-border pt-4'>
      <p className='text-sm text-muted-foreground'>{label}</p>
      <div className='mt-10 h-10 border-b border-muted-foreground/60' />
      <p className='mt-1 text-xs text-muted-foreground'>{t('loanerPrint.signatureDatePlace')}</p>
    </div>
  )
}

export function LoanerLicenceText({ booking }: { booking: Booking }) {
  const { t } = useTranslation('workshop')
  if (!booking.driverLicenceChecked) return <>{t('loanerPrint.no')}</>
  if (!booking.licenceCheckedByName) return <>{t('loanerPrint.yes')}</>
  return <>{t('loanerPrint.licenceCheckedBy', { name: booking.licenceCheckedByName })}</>
}

type Driver = NonNullable<Booking['drivers']>[number]

/** "gültig bis" / "ohne Ablaufdatum"; empty when the retention has removed the licence data. */
function useLicenceSummary() {
  const { t } = useTranslation('workshop')
  return (driver: Driver) => {
    const validity = driver.licenceNoExpiry
      ? t('loanerPrint.noExpiry')
      : driver.licenceValidUntil
        ? t('loanerPrint.validUntil', { date: formatDate(driver.licenceValidUntil) })
        : null
    const licenceClass = driver.licenceClass ? t('loanerPrint.licenceClass', { value: driver.licenceClass }) : null
    return joinParts([licenceClass, validity], ' · ') || t('loanerPrint.licenceDeleted')
  }
}

/** Drivers with licence data and the trip abroad; the API sends drivers only to who may edit loaner bookings. */
export function LoanerPrintDrivers({ booking, customerName }: { booking: Booking; customerName: string }) {
  const { t } = useTranslation('workshop')
  const licence = useLicenceSummary()
  const drivers = booking.drivers ?? []
  if (!booking.handedOverAt || (drivers.length === 0 && !booking.abroadAllowed)) return null
  return (
    <section className='space-y-2' data-testid='loaner-print-drivers'>
      <h2 className='text-lg font-medium'>{t('loanerPrint.driversSection')}</h2>
      {drivers.map((driver, index) => {
        const name = driver.isCustomer ? customerName : driver.name || t('loanerPrint.driverDeleted')
        const address = joinParts([
          driver.addressStreet,
          joinParts([driver.addressZip, driver.addressCity], ' '),
          driver.addressCountry,
        ])
        return (
          <div key={index} className='text-sm'>
            <p className='font-medium'>{index === 0 ? name : t('loanerPrint.additionalDriver', { name })}</p>
            {address ? <p>{address}</p> : null}
            <p className='text-muted-foreground'>{licence(driver)}</p>
          </div>
        )
      })}
      <dl className='text-sm'>
        <PrintRow label={t('loanerPrint.abroad')}>
          {booking.abroadAllowed ? booking.abroadCountries || t('loanerPrint.yes') : t('loanerPrint.no')}
        </PrintRow>
      </dl>
    </section>
  )
}
