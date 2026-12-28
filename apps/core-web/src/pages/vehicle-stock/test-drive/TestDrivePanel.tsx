import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useVehicleTestDrives } from '@/api/vehicle-test-drives'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { useActionAccess } from '@/features/actions/use-action-access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateTime } from '@/lib/format'

/** Who drove this car when, newest first, with the protocol of each drive. */
export function TestDrivePanel({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('vehicleStock')
  const allowed = can(useActionAccess(), 'vehicle_sale.read')
  const { data, isError } = useVehicleTestDrives(vehicleId, allowed)
  if (!allowed) return null
  const drives = data?.data

  return (
    <div className="rounded-lg border p-4 space-y-3" data-testid="test-drive-panel">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t('testDrive.panelTitle')}</h2>
      {isError ? (
        <div role="alert" className="text-sm text-destructive">{t('testDrive.loadFailed')}</div>
      ) : drives?.length === 0 ? (
        <Empty className="p-6 md:p-6">
          <EmptyDescription>{t('testDrive.empty')}</EmptyDescription>
        </Empty>
      ) : (
        <ul className="divide-y">
          {drives?.map((drive) => (
            <li key={drive.id} className="flex items-center justify-between gap-3 py-1 text-sm">
              <span className="min-w-0 break-words">
                <span className="block font-medium">{drive.driverName ?? t('testDrive.erased')}</span>
                <span className="text-muted-foreground">{formatDateTime(drive.startsAt)} · {drive.plate}</span>
              </span>
              <Link
                to={APP_ROUTE_PATHS.vehicleTestDrivePrint.replace(':id', drive.id)}
                className="inline-flex min-h-11 min-w-11 items-center justify-end font-medium text-primary underline-offset-4 hover:underline"
              >
                {t('testDrive.protocol')}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
