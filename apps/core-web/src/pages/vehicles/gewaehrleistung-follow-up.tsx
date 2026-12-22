import { Link } from 'react-router-dom'
import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { Button } from '@/components/ui/button'
import { useTranslation } from 'react-i18next'
import { useFollowUpLabels } from '@/components/follow-up/follow-up-labels'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatDateUtcMedium } from '@/lib/format'
import type { VehicleGewaehrleistungDueRow } from '@/api/vehicle-stock'

export const FOLLOW_UP_STAND_OPTIONS = ['ACTIVE', 'OPEN', 'IN_PROGRESS', 'DONE', 'ALL'] as const

type FollowUp = VehicleGewaehrleistungDueRow['follow_up']
type WorkOrder = VehicleGewaehrleistungDueRow['work_order']

const day = (value: string) => formatDateUtcMedium(`${value.slice(0, 10)}T00:00:00Z`)

/** "Stand" of one case: open without an entry, otherwise the stand of the latest entry (result, who, when, note). */
export function FollowUpStandCell({ followUp, workOrder }: { followUp: FollowUp; workOrder: WorkOrder }) {
  const { t } = useTranslation('vehicles')
  const labels = useFollowUpLabels()
  const stand = followUp?.status ?? 'OPEN'
  return (
    <div className="space-y-1 text-sm" role="presentation" onClick={(event) => event.stopPropagation()}>
      <StatusBadge status={stand} label={labels.stand(stand)} />
      {followUp ? (
        <>
          <p>
            {labels.outcome(followUp.outcome)} · {day(followUp.created_at)}
            {followUp.actor_name ? ` · ${followUp.actor_name}` : ''}
          </p>
          {followUp.note ? <p className="max-w-xs break-words text-muted-foreground">{followUp.note}</p> : null}
          {followUp.follow_up_on ? (
            <p className="text-muted-foreground">{t('followUp.resubmission', { date: day(followUp.follow_up_on) })}</p>
          ) : null}
        </>
      ) : null}
      {workOrder ? (
        <Link
          to={`/workshop/orders/${workOrder.id}`}
          className="inline-flex min-h-11 items-center text-primary underline-offset-2 hover:underline md:min-h-0"
        >
          {workOrder.scheduled_start_at
            ? t('followUp.workOrderDated', { number: workOrder.order_number, date: day(workOrder.scheduled_start_at) })
            : t('followUp.workOrder', { number: workOrder.order_number })}
        </Link>
      ) : null}
    </div>
  )
}

type StandFilterProps = {
  value: (typeof FOLLOW_UP_STAND_OPTIONS)[number]
  onChange: (value: (typeof FOLLOW_UP_STAND_OPTIONS)[number]) => void
}

export function FollowUpStandFilter({ value, onChange }: StandFilterProps) {
  const { t } = useTranslation('vehicles')
  const labels = useFollowUpLabels()
  return (
    <label className="block max-w-xs space-y-1 text-sm">
      <span>{t('followUp.filterLabel')}</span>
      <select data-list-filter
        aria-label={t('followUp.filterAria')}
        className="h-10 w-full rounded-md border bg-background px-3 text-base max-sm:min-h-11 md:text-sm"
        value={value}
        onChange={(event) => onChange(event.target.value as StandFilterProps['value'])}
      >
        {FOLLOW_UP_STAND_OPTIONS.map((option) => (
          <option key={option} value={option}>
            {labels.filter(option)}
          </option>
        ))}
      </select>
    </label>
  )
}

type FollowUpRow = { followUp: FollowUp; workOrder: WorkOrder }

/** "Stand" column (full-width line on phones) with, given the permission, the button that opens the dialog. */
export function buildFollowUpColumns<TRow extends FollowUpRow>({
  t,
  canFollowUp,
  onFollowUp,
}: {
  t: TFunction<'vehicles'>
  canFollowUp: boolean
  onFollowUp: (row: TRow) => void
}): ColumnDef<TRow>[] {
  // One column: the button sits under the stand, so on phones it shares the full-width line and never squeezes the title.
  const standColumn: ColumnDef<TRow> = {
    id: 'followUp',
    enableSorting: false,
    meta: { mobile: 'additional' },
    header: () => t('followUp.columns.stand'),
    cell: ({ row }) => (
      <div className="space-y-2">
        <FollowUpStandCell followUp={row.original.followUp} workOrder={row.original.workOrder} />
        {canFollowUp ? (
          <div role="presentation" onClick={(event) => event.stopPropagation()}>
            <Button
              variant="outline"
              size="sm"
              className="max-sm:min-h-11"
              data-action-id={ENTITY_ACTION_IDS.gewaehrleistungFollowUp}
              onClick={() => onFollowUp(row.original)}
            >
              {t('followUp.action')}
            </Button>
          </div>
        ) : null}
      </div>
    ),
  }
  return [standColumn]
}
