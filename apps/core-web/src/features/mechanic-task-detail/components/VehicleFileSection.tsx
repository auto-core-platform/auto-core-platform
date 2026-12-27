import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useMechanicVehicleFile, type MechanicVehicleFile } from '@/api/mechanic'
import { useVehicleNotices } from '@/api/vehicle-notices'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { EmptyValue } from '@/components/ui/empty-value'
import { formatDateShort, formatOdometerKm } from '@/lib/format'
import { formatVehicleNoticeType, selectIntakeNotices } from '@/pages/vehicles/vehicle-notice-model'

/** AUT-3641: technical data and last visits of the vehicle, one tap away on the task. */
export function VehicleFileSection({ taskId, vehicleId }: { taskId: string; vehicleId: string }) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="col-span-full">
      <CollapsibleTrigger asChild>
        <Button variant="outline" className="min-h-11 w-full justify-between" data-action-exempt="ui-state">
          {t('mechanic.taskDetail.vehicleFile.toggle')}
          <ChevronDown className={open ? 'h-4 w-4 rotate-180' : 'h-4 w-4'} aria-hidden="true" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-4 pt-3">
        <OtherNotices vehicleId={vehicleId} />
        <VehicleFileContent taskId={taskId} />
      </CollapsibleContent>
    </Collapsible>
  )
}

function VehicleFileContent({ taskId }: { taskId: string }) {
  const { t } = useTranslation('workshop')
  const query = useMechanicVehicleFile(taskId)

  if (query.data) {
    return (
      <div className="space-y-4">
        <TechnicalData file={query.data} />
        <Visits visits={query.data.visits} />
      </div>
    )
  }
  if (query.isError) {
    return <LoadError message={t('mechanic.taskDetail.vehicleFile.loadFailed')} onRetry={() => void query.refetch()} />
  }
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {t('mechanic.taskDetail.vehicleFile.loading')}
    </p>
  )
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation('workshop')

  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
      <span>{message}</span>
      <Button variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onRetry}>
        {t('mechanic.taskDetail.vehicleFile.retry')}
      </Button>
    </div>
  )
}

/** The open notices the warning banner above the card leaves out (remarks, service due). */
function OtherNotices({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('workshop')
  const query = useVehicleNotices(vehicleId, 'OPEN')
  const open = query.data?.data ?? []
  const inBanner = new Set(selectIntakeNotices(open).map((notice) => notice.id))
  const notices = open.filter((notice) => !inBanner.has(notice.id))

  if (query.isError && !query.data) {
    return <LoadError message={t('mechanic.taskDetail.vehicleFile.noticesFailed')} onRetry={() => void query.refetch()} />
  }
  if (notices.length === 0) {
    return null
  }

  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{t('mechanic.taskDetail.vehicleFile.notices')}</h3>
      <ul className="space-y-2">
        {notices.map((notice) => (
          <li key={notice.id} className="space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{formatVehicleNoticeType(notice.type)}</Badge>
              <span className="font-medium break-words">{notice.title}</span>
              {notice.due_date ? <span>{formatDateShort(notice.due_date)}</span> : null}
              {notice.due_mileage ? <span>{formatOdometerKm(notice.due_mileage)}</span> : null}
            </div>
            {notice.body ? (
              <p className="whitespace-pre-wrap break-words text-muted-foreground">{notice.body}</p>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

function TechnicalData({ file }: { file: MechanicVehicleFile }) {
  const { t } = useTranslation('workshop')
  const fuel = file.fuelType
    ? t(`mechanic.taskDetail.vehicleFile.fuelTypes.${file.fuelType}`, { defaultValue: file.fuelType })
    : null
  const rows = [
    ['engineCode', file.engineCode],
    ['firstRegistration', file.firstRegistrationDate ? formatDateShort(file.firstRegistrationDate) : null],
    ['fuel', fuel],
    ['power', file.powerKw ? `${file.powerKw} kW` : null],
  ] as const

  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {rows.map(([key, value]) => (
        <div key={key}>
          <dt className="text-xs text-muted-foreground uppercase tracking-wide">
            {t(`mechanic.taskDetail.vehicleFile.${key}`)}
          </dt>
          <dd className="font-medium break-words">{value ?? <EmptyValue />}</dd>
        </div>
      ))}
    </dl>
  )
}

function Visits({ visits }: { visits: MechanicVehicleFile['visits'] }) {
  const { t } = useTranslation('workshop')

  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{t('mechanic.taskDetail.vehicleFile.visits')}</h3>
      {visits.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('mechanic.taskDetail.vehicleFile.noVisits')}</p>
      ) : (
        <ul className="divide-y">
          {visits.map((visit) => (
            <li key={visit.orderId} className="py-2">
              <p className="flex flex-wrap justify-between gap-x-3 text-sm font-medium">
                <span>{formatDateShort(visit.date)}</span>
                <span>{formatOdometerKm(visit.odometer)}</span>
              </p>
              <p className="text-sm break-words text-muted-foreground">
                {visit.work.join(', ') || t('mechanic.taskDetail.vehicleFile.noWork')}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
