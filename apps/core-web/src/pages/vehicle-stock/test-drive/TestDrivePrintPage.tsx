import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useVehicleTestDriveProtocol, type VehicleTestDriveProtocol } from '@/api/vehicle-test-drives'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { createTestDrivePrintAction } from '@/features/actions/vehicle-stock-actions'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateTime } from '@/lib/format'
import { formatOdometer, joinParts, LoanerPrintSignature, PrintRow } from '@/pages/workshop/loaner-print-sections'

function Letterhead({ operator }: { operator: VehicleTestDriveProtocol['operator'] }) {
  const cityLine = joinParts([operator.addressZip, operator.addressCity], ' ')
  const contact = joinParts([operator.phone, operator.email], ' · ')
  return (
    <div className="space-y-0.5 text-sm">
      <p className="text-lg font-semibold">{operator.name}</p>
      {operator.addressStreet ? <p>{operator.addressStreet}</p> : null}
      {cityLine ? <p>{cityLine}</p> : null}
      {contact ? <p className="text-muted-foreground">{contact}</p> : null}
    </div>
  )
}

function VehicleSection({ drive }: { drive: VehicleTestDriveProtocol }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <section className="space-y-1">
      <h2 className="text-lg font-medium">{t('testDrive.print.vehicle')}</h2>
      <p className="font-medium">{drive.make} {drive.model}</p>
      <dl className="space-y-1 text-sm">
        <PrintRow label={t('testDrive.plate')}>{drive.plate}</PrintRow>
        <PrintRow label={t('testDrive.print.vin')}>{drive.vin || '–'}</PrintRow>
        <PrintRow label={t('testDrive.print.mileage')}>{formatOdometer(drive.mileageOut) ?? '–'}</PrintRow>
        <PrintRow label={t('testDrive.print.period')}>
          {formatDateTime(drive.startsAt)} – {formatDateTime(drive.endsAt)}
        </PrintRow>
        <PrintRow label={t('testDrive.print.damages')}>
          <span className="whitespace-pre-wrap">{drive.knownDamages || '–'}</span>
        </PrintRow>
      </dl>
    </section>
  )
}

function DriverSection({ drive }: { drive: VehicleTestDriveProtocol }) {
  const { t } = useTranslation('vehicleStock')
  const checked = drive.licenceCheckedName
    ? t('testDrive.print.yesBy', { name: drive.licenceCheckedName })
    : t('testDrive.print.yes')
  return (
    <section className="space-y-1">
      <h2 className="text-lg font-medium">{t('testDrive.print.driver')}</h2>
      <p className="font-medium">{drive.driverName ?? t('testDrive.erased')}</p>
      <dl className="space-y-1 text-sm">
        {drive.driverCompanyName ? <PrintRow label={t('testDrive.print.company')}>{drive.driverCompanyName}</PrintRow> : null}
        <PrintRow label={t('testDrive.print.address')}>{drive.driverAddress || '–'}</PrintRow>
        <PrintRow label={t('testDrive.print.phone')}>{drive.driverPhone || '–'}</PrintRow>
        <PrintRow label={t('testDrive.print.licence')}>{checked}</PrintRow>
      </dl>
    </section>
  )
}

function Actions({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const printAction = useMemo(() => createTestDrivePrintAction(t), [t])
  return (
    <div className="flex justify-end gap-2 print:hidden">
      <Button variant="outline" className="min-h-11" asChild>
        <Link to={APP_ROUTE_PATHS.vehicleStockDetail.replace(':vehicleId', vehicleId)}>{t('testDrive.print.back')}</Link>
      </Button>
      <RegistryActionButton action={printAction} record={{}} runContext={{}} access={access} variant="default" showIcon={false} className="min-h-11" />
    </div>
  )
}

export default function TestDrivePrintPage() {
  const { t } = useTranslation('vehicleStock')
  const { id = '' } = useParams<{ id: string }>()
  const { data: drive, isLoading } = useVehicleTestDriveProtocol(id)
  useDocumentTitle(drive ? `${drive.make} ${drive.model}` : undefined)

  if (isLoading) return <p className="p-8 text-muted-foreground">{t('testDrive.print.loading')}</p>
  if (!drive) return <p role="alert" className="p-8 text-destructive">{t('testDrive.print.notFound')}</p>

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8 print:space-y-3 print:p-0">
      <Actions vehicleId={drive.vehicleId} />
      <Letterhead operator={drive.operator} />
      <h1 className="border-b border-border pb-2 text-2xl font-semibold">{t('testDrive.print.title')}</h1>
      <VehicleSection drive={drive} />
      <DriverSection drive={drive} />
      <section className="space-y-1">
        <h2 className="text-lg font-medium">{t('testDrive.print.terms')}</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>{t('testDrive.print.termDriver')}</li>
          <li>{t('testDrive.print.termFines')}</li>
          <li>{t('testDrive.print.termDamage')}</li>
        </ul>
      </section>
      <section className="space-y-1">
        <h2 className="text-lg font-medium">{t('testDrive.print.return')}</h2>
        <dl className="space-y-4 text-sm">
          <PrintRow label={t('testDrive.print.returnTime')}>________________</PrintRow>
          <PrintRow label={t('testDrive.print.returnMileage')}>________________</PrintRow>
        </dl>
      </section>
      <div className="grid gap-6 sm:grid-cols-2 print:grid-cols-2">
        <LoanerPrintSignature label={t('testDrive.print.signatureDriver')} />
        <LoanerPrintSignature label={t('testDrive.print.signatureDealer')} />
      </div>
    </div>
  )
}
