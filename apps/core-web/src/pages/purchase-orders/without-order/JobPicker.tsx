import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import type { WorkshopOrder } from '@/api/types'
import { useWorkshopOrder, useWorkshopOrders } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatVehicleLabel, joinLabelParts } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { formatCustomerName } from '@/lib/format-customer-name'
import type { DraftJob } from './direct-receipt-form'

/** Statuses of a job that still waits for parts (the API refuses the others). */
const OPEN_JOB_STATUSES = new Set<WorkshopOrder['status']>(['SCHEDULED', 'INTAKE', 'IN_PROGRESS'])

function toDraftJob(order: WorkshopOrder): DraftJob {
  const orderNumber = order.order_number ?? order.id
  return {
    id: order.id,
    orderNumber,
    label: joinLabelParts([
      orderNumber,
      formatCustomerName(order.customer),
      order.vehicle?.plate ?? formatVehicleLabel(order.vehicle),
    ]),
  }
}

/** Optional workshop order the parts are reserved for; `presetId` comes from the job's own page. */
export function JobPicker({ job, onChange, presetId }: { job: DraftJob | null; onChange: (job: DraftJob | null) => void; presetId: string }) {
  const { t } = useTranslation('finance')
  const [search, setSearch] = useState('')
  const term = search.trim()
  const { data: preset } = useWorkshopOrder(presetId)
  const { data, isFetching } = useWorkshopOrders(
    { page: 1, pageSize: 20, search: term, filters: [] },
    { enabled: !job && term.length > 1 },
  )
  const hits = term.length > 1 ? (data?.data ?? []).filter((order) => OPEN_JOB_STATUSES.has(order.status)) : []
  const [presetApplied, setPresetApplied] = useState(false)

  useEffect(() => {
    if (!preset || presetApplied) return
    setPresetApplied(true)
    if (OPEN_JOB_STATUSES.has(preset.status)) onChange(toDraftJob(preset))
  }, [preset, presetApplied, onChange])

  if (job) {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium">{t('purchaseOrders.withoutOrder.job')}</p>
        <div className="flex items-center justify-between gap-2 rounded-md border px-3">
          <span className="min-w-0 break-words py-2 text-sm" data-testid="direct-job">{job.label}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            data-action-exempt="ui-state"
            className="min-h-11 min-w-11"
            aria-label={t('purchaseOrders.withoutOrder.removeJob')}
            onClick={() => onChange(null)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="direct-job-search">{t('purchaseOrders.withoutOrder.job')}</Label>
      <Input
        id="direct-job-search"
        className="max-sm:min-h-11"
        value={search}
        placeholder={t('purchaseOrders.withoutOrder.jobSearch')}
        onChange={(event) => setSearch(event.target.value)}
      />
      {term.length > 1 && !isFetching && hits.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('purchaseOrders.withoutOrder.noJob')}</p>
      ) : null}
      {hits.length > 0 && (
        <ul className="divide-y rounded-md border">
          {hits.map((order) => (
            <li key={order.id}>
              <button
                type="button"
                data-action-exempt="ui-state"
                className="min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-muted"
                onClick={() => {
                  onChange(toDraftJob(order))
                  setSearch('')
                }}
              >
                {toDraftJob(order).label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
