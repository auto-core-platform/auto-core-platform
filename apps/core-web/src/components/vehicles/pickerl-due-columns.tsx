import type { components } from '@/api/generated/openapi'
import type { PickerlHideReason } from '@/api/vehicles'
import type { ColumnFiltersState } from '@tanstack/react-table'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { TFunction } from 'i18next'
import { Button } from '@/components/ui/button'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { InfoHint } from '@/components/ui/info-hint'
import { PickerlStatusBadge } from './PickerlStatusBadge'
import { formatIsoDateOnly, formatIsoDateOnlyLocalized, formatIsoMonth } from '@/lib/format/display'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import {
  PickerlContactCell,
  PickerlPhoneCell,
  type PickerlContactChannel,
  type PickerlContactOutcome,
} from './PickerlContactCell'
import { DEFAULT_OLDER_THAN_DAYS, WINDOW_ALL, type ContactedFilter } from './PickerlDueFilters'

export type PickerlDueRow = {
  id: string
  plate: string
  vehicle: string
  customer: string
  dueMonth: string
  status: string
  latestValidUntil: string | null
  daysRemaining: number | null
  lastInspection: string | null
  lastContactedAt: string | null
  lastContactChannel: PickerlContactChannel | null
  lastContactBy: string | null
  lastContactNote: string | null
  followUpOn: string | null
  lastContactOutcome: PickerlContactOutcome | null
  phoneConsentAllowed: boolean
  phone: string
  email: string
  openPickerlOrder: {
    id: string
    order_number: string
    site_id?: string | null
    site_name?: string | null
    is_active_site?: boolean
  } | null
  hidden: PickerlHiddenInfo | null
}

export type PickerlHiddenInfo = {
  reason: PickerlHideReason
  note: string | null
  hiddenAt: string
  hiddenBy: string | null
}

export type PickerlDueQueryParams = {
  window?: 30 | 60 | 90
  status?: string
  exclude_unknown?: 'true'
  contacted?: ContactedFilter
  contactedDays?: number
  followUp?: 'due'
  hidden?: 'only'
  search?: string
  page?: number
  pageSize?: number
}

/** Default work list = dashboard card. Applied by the page only when the URL carries no filter at all, so older links and saved views keep their meaning. */
export const PICKERL_DEFAULT_FILTERS: ColumnFiltersState = [{ id: 'window', value: '30' }]

export function buildPickerlDueQueryParams(
  tableQueryParams: { page?: number; pageSize?: number; search?: string },
  columnFilters: ColumnFiltersState,
): PickerlDueQueryParams {
  const params: PickerlDueQueryParams = {
    page: tableQueryParams.page,
    pageSize: tableQueryParams.pageSize,
  }
  const search = tableQueryParams.search?.trim()
  if (search) {
    params.search = search
  }
  const statusFilter = columnFilters.find((f) => f.id === 'status')
  if (statusFilter?.value) {
    params.status = statusFilter.value as string
  }
  const windowFilter = columnFilters.find((f) => f.id === 'window')
  if (windowFilter?.value && windowFilter.value !== WINDOW_ALL) {
    params.window = Number(windowFilter.value) as 30 | 60 | 90
  }
  if (!params.status) {
    // Vehicles without Pickerl data are a data-maintenance task: only the status filter "Unbekannt" lists them.
    params.exclude_unknown = 'true'
  }
  if (columnFilters.some((f) => f.id === 'hidden' && f.value === 'only')) {
    params.hidden = 'only'
  }
  const contactedFilter = columnFilters.find((f) => f.id === 'contacted')
  if (contactedFilter?.value) {
    params.contacted = contactedFilter.value as ContactedFilter
    if (params.contacted === 'older_than') {
      const daysFilter = columnFilters.find((f) => f.id === 'contactedDays')
      const parsedDays = Number(daysFilter?.value)
      params.contactedDays =
        Number.isFinite(parsedDays) && parsedDays > 0
          ? parsedDays
          : DEFAULT_OLDER_THAN_DAYS
    }
  }
  if (columnFilters.some((f) => f.id === 'followUp' && f.value === 'due')) {
    params.followUp = 'due'
  }
  return params
}

function formatCustomerName(
  customer: components['schemas']['VehicleResponseDto']['customer'],
): string {
  if (!customer) return ''
  if (customer.type === 'COMPANY' && customer.company_name) {
    return customer.company_name
  }
  return `${customer.first_name ?? ''} ${customer.last_name ?? ''}`.trim()
}

function mapLastContact(vehicle: components['schemas']['VehicleResponseDto']) {
  return {
    lastContactedAt: vehicle.last_contacted_at ?? null,
    lastContactChannel:
      (vehicle.last_contact_channel as PickerlContactChannel | null | undefined) ?? null,
    lastContactBy: vehicle.last_contact_by ?? null,
    lastContactNote: vehicle.last_contact_note ?? null,
    followUpOn: vehicle.follow_up_on ?? null,
    lastContactOutcome: vehicle.last_contact_outcome ?? null,
  }
}

function mapHiddenInfo(
  hidden: components['schemas']['VehicleResponseDto']['pickerl_hidden'],
): PickerlHiddenInfo | null {
  if (!hidden) return null
  return {
    reason: hidden.reason,
    note: hidden.note,
    hiddenAt: formatDate(hidden.hidden_at),
    hiddenBy: hidden.hidden_by,
  }
}

export function mapPickerlDueRow(
  vehicle: components['schemas']['VehicleResponseDto'],
  emDash: string,
  language = 'de',
): PickerlDueRow {
  const pickerlDue = (vehicle.pickerl_due ?? {}) as Record<string, unknown>
  const lastInspectedOn = pickerlDue.last_inspected_on as string | null | undefined
  const dueMonthRaw = pickerlDue.due_month as string | null | undefined
  const latestValidUntil = pickerlDue.latest_valid_until as string | null | undefined
  const daysRemaining = pickerlDue.days_remaining as number | null | undefined

  return {
    id: vehicle.id,
    plate: vehicle.plate || '',
    vehicle: `${vehicle.make} ${vehicle.model}`,
    customer: formatCustomerName(vehicle.customer),
    dueMonth: dueMonthRaw ? formatIsoMonth(String(dueMonthRaw)) : emDash,
    status: (pickerlDue.status as string) || 'UNKNOWN',
    latestValidUntil: latestValidUntil ?? null,
    daysRemaining: daysRemaining ?? null,
    lastInspection: lastInspectedOn ? formatIsoDateOnlyLocalized(lastInspectedOn, language) : null,
    ...mapLastContact(vehicle),
    phoneConsentAllowed: Boolean(vehicle.phone_consent_allowed),
    phone: vehicle.customer?.phone || '',
    email: vehicle.customer?.email || '',
    openPickerlOrder: vehicle.open_pickerl_order ?? null,
    hidden: mapHiddenInfo(vehicle.pickerl_hidden),
  }
}

function PickerlHiddenCell({
  hidden,
  t,
  emDash,
}: {
  hidden: PickerlHiddenInfo | null
  t: TFunction<'vehicles'>
  emDash: string
}) {
  if (!hidden) return <span>{emDash}</span>
  return (
    <div className="space-y-0.5">
      <div>{t(`pickerlDue.hideDialog.reasons.${hidden.reason}`)}</div>
      <div className="text-xs text-muted-foreground">
        {t('pickerlDue.hiddenMeta', { by: hidden.hiddenBy ?? emDash, date: hidden.hiddenAt })}
      </div>
      {hidden.note ? <div className="text-xs text-muted-foreground">{hidden.note}</div> : null}
    </div>
  )
}

function remainingText(t: TFunction<'vehicles'>, days: number): string {
  return days === 0 ? t('pickerlDue.graceLastDay') : t('pickerlDue.graceRemaining', { count: days })
}

export function buildPickerlDueColumns({
  t,
  emDash,
  canManagePickerl,
  onRecordContact,
  onRecordPickerl,
  onOpenOrder,
  onCreateOrder,
  onHide,
  onUnhide,
}: {
  t: TFunction<'vehicles'>
  emDash: string
  canManagePickerl: boolean
  onRecordContact: (row: PickerlDueRow) => void
  onRecordPickerl: (vehicleId: string) => void
  onOpenOrder: (order: NonNullable<PickerlDueRow['openPickerlOrder']>) => void
  onCreateOrder: (vehicleId: string) => void
  onHide: (row: PickerlDueRow) => void
  onUnhide: (vehicleId: string) => void
}): ColumnDef<PickerlDueRow>[] {
  const dim = (row: PickerlDueRow) =>
    cn(!row.phoneConsentAllowed && 'text-muted-foreground opacity-60')

  return [
    {
      accessorKey: 'plate',
      enableSorting: false,
      meta: { mobile: 'title' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.plate')} />
      ),
      cell: ({ row }) => <span className={dim(row.original)}>{row.original.plate}</span>,
    },
    {
      accessorKey: 'vehicle',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.vehicle')} />
      ),
      cell: ({ row }) => <span className={dim(row.original)}>{row.original.vehicle}</span>,
    },
    {
      accessorKey: 'customer',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.customer')} />
      ),
      cell: ({ row }) => <span className={dim(row.original)}>{row.original.customer}</span>,
    },
    {
      accessorKey: 'dueMonth',
      enableSorting: false,
      meta: { mobile: 'subtitle' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.dueMonth')} />
      ),
      cell: ({ row }) => (
        <span className={cn('whitespace-nowrap tabular-nums', dim(row.original))}>{row.original.dueMonth}</span>
      ),
    },
    {
      accessorKey: 'latestValidUntil',
      enableSorting: false,
      meta: { mobile: 'trailing' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.graceEnd')} />
      ),
      cell: ({ row }) => {
        const { latestValidUntil, daysRemaining } = row.original
        if (!latestValidUntil) return <span className={dim(row.original)}>{emDash}</span>
        return (
          <span className={dim(row.original)} data-testid="pickerl-grace-end">
            {formatIsoDateOnly(latestValidUntil)}
            {daysRemaining !== null ? (
              <span className="block text-xs text-muted-foreground">
                {remainingText(t, daysRemaining)}
              </span>
            ) : null}
          </span>
        )
      },
    },
    {
      accessorKey: 'status',
      enableSorting: false,
      meta: { mobile: 'status' },
      header: ({ column }) => (
        <div className="flex items-center gap-1">
          <DataTableColumnHeader column={column} title={t('pickerlDue.columns.status')} />
          <InfoHint label={t('pickerlDue.statusInfoAria')}>{t('pickerlDue.statusInfo')}</InfoHint>
        </div>
      ),
      cell: ({ row }) => <PickerlStatusBadge status={row.original.status} />,
    },
    {
      accessorKey: 'lastInspection',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.lastInspection')} />
      ),
      cell: ({ row }) => (
        <span className={dim(row.original)}>{row.original.lastInspection ?? emDash}</span>
      ),
    },
    {
      id: 'lastContact',
      enableSorting: false,
      meta: { mobile: 'details' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.lastContact')} />
      ),
      cell: ({ row }) => (
        <PickerlContactCell
          contactedAt={row.original.lastContactedAt}
          channel={row.original.lastContactChannel}
          actorName={row.original.lastContactBy}
          note={row.original.lastContactNote}
          followUpOn={row.original.followUpOn}
          outcome={row.original.lastContactOutcome}
          emDash={emDash}
          dimmed={!row.original.phoneConsentAllowed}
        />
      ),
    },
    {
      accessorKey: 'phone',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.phone')} />
      ),
      cell: ({ row }) => (
        <PickerlPhoneCell
          phone={row.original.phone}
          phoneConsentAllowed={row.original.phoneConsentAllowed}
          emDash={emDash}
        />
      ),
    },
    {
      accessorKey: 'email',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.email')} />
      ),
      cell: ({ row }) => <span className={dim(row.original)}>{row.original.email}</span>,
    },
    {
      id: 'hidden',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.hidden')} />
      ),
      cell: ({ row }) => <PickerlHiddenCell hidden={row.original.hidden} t={t} emDash={emDash} />,
    },
    {
      id: 'actions',
      enableSorting: false,
      cell: ({ row }) => (
        <div
          className="flex flex-wrap justify-end gap-2 max-sm:flex-col max-sm:items-stretch max-sm:gap-3"
          role="presentation"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.key === 'Enter' && e.stopPropagation()}
        >
          {canManagePickerl && row.original.hidden ? (
            <Button
              variant="outline"
              size="sm"
              className="max-sm:min-h-11"
              data-action-id={ENTITY_ACTION_IDS.vehiclePickerlUnhide}
              onClick={() => onUnhide(row.original.id)}
            >
              {t('pickerlDue.unhideAction')}
            </Button>
          ) : null}
          {canManagePickerl && !row.original.hidden ? (
            <>
              <Button
                variant="outline"
                size="sm"
                className="max-sm:min-h-11"
                data-action-id={ENTITY_ACTION_IDS.vehiclePickerlContact}
                onClick={() => onRecordContact(row.original)}
              >
                {t('pickerlDue.recordContact')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="max-sm:min-h-11"
                onClick={() => onRecordPickerl(row.original.id)}
              >
                {t('pickerlDue.recordPickerl')}
              </Button>
              {row.original.openPickerlOrder ? (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    className="max-sm:min-h-11"
                    onClick={() => onOpenOrder(row.original.openPickerlOrder!)}
                  >
                    {t('pickerlDue.openOrder')}
                  </Button>
                  {row.original.openPickerlOrder.is_active_site === false && row.original.openPickerlOrder.site_name ? (
                    <span
                      className="w-full whitespace-nowrap text-right text-xs text-muted-foreground max-sm:text-left"
                      data-testid="pickerl-open-order-site"
                    >
                      {t('pickerlDue.openOrderSite', {
                        orderNumber: row.original.openPickerlOrder.order_number,
                        site: row.original.openPickerlOrder.site_name,
                      })}
                    </span>
                  ) : null}
                </>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="max-sm:min-h-11"
                  onClick={() => onCreateOrder(row.original.id)}
                >
                  {t('pickerlDue.createOrder')}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                className="max-sm:min-h-11"
                data-action-id={ENTITY_ACTION_IDS.vehiclePickerlHide}
                onClick={() => onHide(row.original)}
              >
                {t('pickerlDue.hideAction')}
              </Button>
            </>
          ) : null}
        </div>
      ),
    },
  ]
}
