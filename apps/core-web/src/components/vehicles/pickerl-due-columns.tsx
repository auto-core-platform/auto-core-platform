import { isHuAuDue } from '@/lib/i18n/inspection-wording'
import type { components } from '@/api/generated/openapi'
import type { PhoneContact } from '@/components/customers/phone-contact-badge'
import type { PickerlHideReason } from '@/api/vehicles'
import type { ColumnFiltersState } from '@tanstack/react-table'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { TFunction } from 'i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { InfoHint } from '@/components/ui/info-hint'
import { CustomerContactHintBadges, type CustomerContactHint } from '@/components/customers/CustomerContactHintBadges'
import { PickerlStatusBadge } from './PickerlStatusBadge'
import { formatIsoDateOnly, formatIsoDateOnlyLocalized, formatIsoMonth } from '@/lib/format/display'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatDate } from '@/lib/format'
import type { CustomerPhoneNumber } from '@/lib/phone-digits'
import {
  PickerlContactCell,
  PickerlPhoneCell,
  type PickerlContactChannel,
  type PickerlContactOutcome,
} from './PickerlContactCell'
import { companyContactPerson, formatCustomerName } from '@/lib/format-customer-name'
import { DEFAULT_OLDER_THAN_DAYS, WINDOW_ALL, type ContactedFilter } from './PickerlDueFilters'

export type PickerlDueRow = {
  id: string
  plate: string
  vehicle: string
  customer: string
  customerHint?: CustomerContactHint | null
  contactPerson: string | null
  dueMonth: string
  status: string
  /** Why the status is UNKNOWN (from `pickerl_due.warnings`); null for every other status. */
  unknownReason: PickerlUnknownReason | null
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
  phoneContact: PhoneContact
  phone: string
  furtherPhones?: CustomerPhoneNumber[]
  email: string
  openPickerlOrder: {
    id: string
    order_number: string
    site_id?: string | null
    site_name?: string | null
    is_active_site?: boolean
    scheduled_start_at?: string | null
  } | null
  hidden: PickerlHiddenInfo | null
  /** German HU/AU date: no §57a sticker, tolerance or order (AUT-4309). */
  huAu?: boolean
}

export type PickerlUnknownReason = 'FIRST_REGISTRATION_MISSING' | 'NO_INSPECTION_RECORDS'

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
  phoneConsent?: 'yes' | 'no'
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
  params.phoneConsent = readPhoneConsentFilter(columnFilters)
  return params
}

function readPhoneConsentFilter(columnFilters: ColumnFiltersState): 'yes' | 'no' | undefined {
  const value = columnFilters.find((f) => f.id === 'phoneConsent')?.value
  return value === 'yes' || value === 'no' ? value : undefined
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

function mapUnknownReason(status: string, warnings: unknown): PickerlUnknownReason | null {
  if (status !== 'UNKNOWN') return null
  const codes = Array.isArray(warnings) ? warnings.map((w) => (w as { code?: string }).code) : []
  return codes.includes('NO_INSPECTION_RECORDS') ? 'NO_INSPECTION_RECORDS' : 'FIRST_REGISTRATION_MISSING'
}

/** Status badge; an unknown status adds its reason and a link to the vehicle, where the Erstzulassung can be entered. */
function PickerlStatusCell({ row, t }: { row: PickerlDueRow; t: TFunction<'vehicles'> }) {
  const { status, unknownReason, id } = row
  if (!unknownReason) return <PickerlStatusBadge status={status} />
  const missingRegistration = unknownReason === 'FIRST_REGISTRATION_MISSING'
  return (
    <div className="space-y-1" data-testid="pickerl-unknown-reason">
      <PickerlStatusBadge status={status} />
      <p className="text-xs text-muted-foreground">
        {t(missingRegistration ? 'pickerlSection.missingFirstRegistration' : 'pickerlSection.noInspectionRecorded')}
      </p>
      {missingRegistration ? (
        <Link
          to={`/vehicles/${encodeURIComponent(id)}`}
          className="inline-flex min-h-11 items-center text-xs underline"
          onClick={(e) => e.stopPropagation()}
        >
          {t('recordPickerlDialog.firstRegistrationLink')}
        </Link>
      ) : null}
    </div>
  )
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

  const status = (pickerlDue.status as string) || 'UNKNOWN'
  const huAu = isHuAuDue(pickerlDue)

  return {
    id: vehicle.id,
    plate: vehicle.plate || '',
    vehicle: `${vehicle.make} ${vehicle.model}`,
    customer: formatCustomerName(vehicle.customer),
    customerHint: vehicle.customer_hint,
    contactPerson: companyContactPerson(vehicle.customer),
    dueMonth: dueMonthRaw ? formatIsoMonth(String(dueMonthRaw)) : emDash,
    status,
    huAu,
    // A HU/AU date is unknown only because none was entered.
    unknownReason: huAu ? null : mapUnknownReason(status, pickerlDue.warnings),
    latestValidUntil: latestValidUntil ?? null,
    daysRemaining: daysRemaining ?? null,
    lastInspection: lastInspectedOn ? formatIsoDateOnlyLocalized(lastInspectedOn, language) : null,
    ...mapLastContact(vehicle),
    phoneConsentAllowed: Boolean(vehicle.phone_consent_allowed),
    phoneContact: vehicle.phone_contact ?? (vehicle.phone_consent_allowed ? 'GRANTED' : 'UNKNOWN'),
    phone: vehicle.customer?.phone || '',
    furtherPhones: vehicle.customer?.further_phones,
    email: vehicle.customer?.email || '',
    openPickerlOrder: huAu ? null : (vehicle.open_pickerl_order ?? null),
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

function PickerlPlanButton({ href, label }: { href: string | null; label: string }) {
  if (!href) return null
  return (
    <Button asChild variant="outline" size="sm" className="max-sm:min-h-11">
      <Link to={href}>{label}</Link>
    </Button>
  )
}

/** New sticker and §57a order of a row. */
function PickerlInspectionButtons({
  row,
  t,
  onRecordPickerl,
  onOpenOrder,
  onCreateOrder,
}: {
  row: PickerlDueRow
  t: TFunction<'vehicles'>
  onRecordPickerl: (row: PickerlDueRow) => void
  onOpenOrder: (order: NonNullable<PickerlDueRow['openPickerlOrder']>) => void
  onCreateOrder: (vehicleId: string) => void
}) {
  const order = row.openPickerlOrder
  return (
    <>
      <Button variant="outline" size="sm" className="max-sm:min-h-11" onClick={() => onRecordPickerl(row)}>
        {t('pickerlDue.recordPickerl')}
      </Button>
      {order ? (
        <>
          <Button variant="outline" size="sm" className="max-sm:min-h-11" onClick={() => onOpenOrder(order)}>
            {t('pickerlDue.openOrder')}
          </Button>
          {order.is_active_site === false && order.site_name ? (
            <span
              className="w-full whitespace-nowrap text-right text-xs text-muted-foreground max-sm:text-left"
              data-testid="pickerl-open-order-site"
            >
              {t('pickerlDue.openOrderSite', { orderNumber: order.order_number, site: order.site_name })}
            </span>
          ) : null}
        </>
      ) : (
        <Button variant="outline" size="sm" className="max-sm:min-h-11" onClick={() => onCreateOrder(row.id)}>
          {t('pickerlDue.createOrder')}
        </Button>
      )}
    </>
  )
}

/** §57a columns a HU/AU list has no values for: the tolerance end and the last inspection. */
const PICKERL_57A_COLUMNS: readonly string[] = ['latestValidUntil', 'lastInspection']

export function buildPickerlDueColumns({
  huAu = false,
  t,
  emDash,
  canManagePickerl,
  onRecordContact,
  onRecordPickerl,
  onOpenOrder,
  onCreateOrder,
  onHide,
  onUnhide,
  getPlanHref,
}: {
  huAu?: boolean
  t: TFunction<'vehicles'>
  emDash: string
  canManagePickerl: boolean
  onRecordContact: (row: PickerlDueRow) => void
  onRecordPickerl: (row: PickerlDueRow) => void
  onOpenOrder: (order: NonNullable<PickerlDueRow['openPickerlOrder']>) => void
  onCreateOrder: (vehicleId: string) => void
  onHide: (row: PickerlDueRow) => void
  onUnhide: (vehicleId: string) => void
  getPlanHref: (row: PickerlDueRow) => string | null
}): ColumnDef<PickerlDueRow>[] {
  const columns: ColumnDef<PickerlDueRow>[] = [
    {
      accessorKey: 'plate',
      enableSorting: false,
      meta: { mobile: 'title' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.plate')} />
      ),
      cell: ({ row }) => <span>{row.original.plate}</span>,
    },
    {
      accessorKey: 'vehicle',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.vehicle')} />
      ),
      cell: ({ row }) => <span>{row.original.vehicle}</span>,
    },
    {
      accessorKey: 'customer',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.customer')} />
      ),
      cell: ({ row }) => (
        <div className="space-y-1">
          <span>{row.original.customer}</span>
          <CustomerContactHintBadges hint={row.original.customerHint} />
        </div>
      ),
    },
    {
      accessorKey: 'dueMonth',
      enableSorting: false,
      meta: { mobile: 'subtitle' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.dueMonth')} />
      ),
      cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{row.original.dueMonth}</span>,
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
        if (!latestValidUntil) return <span>{emDash}</span>
        return (
          <span data-testid="pickerl-grace-end">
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
      cell: ({ row }) => <PickerlStatusCell row={row.original} t={t} />,
    },
    {
      accessorKey: 'lastInspection',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('pickerlDue.columns.lastInspection')} />
      ),
      cell: ({ row }) => (
        <span>{row.original.lastInspection ?? emDash}</span>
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
          furtherPhones={row.original.furtherPhones}
          phoneContact={row.original.phoneContact}
          doNotContact={row.original.customerHint?.do_not_contact}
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
      cell: ({ row }) => <span>{row.original.email}</span>,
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
          data-pickerl-row={row.original.id}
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
                variant="default"
                size="sm"
                className="max-sm:min-h-11"
                data-action-id={ENTITY_ACTION_IDS.vehiclePickerlContact}
                onClick={() => onRecordContact(row.original)}
              >
                {t('pickerlDue.recordContact')}
              </Button>
              <PickerlPlanButton href={getPlanHref(row.original)} label={t('dueRowActions.plan')} />
              {row.original.huAu ? null : (
                <PickerlInspectionButtons row={row.original} t={t} onRecordPickerl={onRecordPickerl} onOpenOrder={onOpenOrder} onCreateOrder={onCreateOrder} />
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
  return huAu
    ? columns.filter((column) => !PICKERL_57A_COLUMNS.includes(String((column as { accessorKey?: string }).accessorKey)))
    : columns
}
