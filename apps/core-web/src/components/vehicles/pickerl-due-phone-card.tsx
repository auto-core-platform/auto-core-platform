import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PhoneContactBadge } from '@/components/customers/phone-contact-badge'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { CustomerContactHintBadges } from '@/components/customers/CustomerContactHintBadges'
import { PickerlContactCell, PickerlPhoneCell } from './PickerlContactCell'
import type { PickerlDueRow } from './pickerl-due-columns'

type PickerlPhoneCardProps = {
  row: PickerlDueRow
  emDash: string
  canManagePickerl: boolean
  onRecordContact: (row: PickerlDueRow) => void
  onUnhide: (vehicleId: string) => void
}

/** Number as `tel:` link with phone consent; without it the consent state stands in the same place. */
function PickerlCardPhone({ row, emDash }: { row: PickerlDueRow; emDash: string }) {
  return (
    <div className="flex min-h-11 items-center" data-testid="pickerl-card-phone">
      {row.customerHint?.do_not_contact || row.phoneContact === 'GRANTED' ? (
        <PickerlPhoneCell
          phone={row.phone}
          furtherPhones={row.furtherPhones}
          phoneContact={row.phoneContact}
          doNotContact={row.customerHint?.do_not_contact}
          emDash={emDash}
        />
      ) : (
        <PhoneContactBadge state={row.phoneContact} noConsentTestId="pickerl-no-consent-badge" tooltip={false} />
      )}
    </div>
  )
}

/** The one visible button of a card; every other row action lives in the "..." menu. */
function PickerlCardPrimaryAction({ row, canManagePickerl, onRecordContact, onUnhide }: Omit<PickerlPhoneCardProps, 'emDash'>) {
  const { t } = useTranslation('vehicles')
  if (!canManagePickerl) return null
  return row.hidden ? (
    <Button
      variant="outline"
      className="min-h-11 w-full"
      data-action-id={ENTITY_ACTION_IDS.vehiclePickerlUnhide}
      onClick={() => onUnhide(row.id)}
    >
      {t('pickerlDue.unhideAction')}
    </Button>
  ) : (
    <Button
      className="min-h-11 w-full"
      data-action-id={ENTITY_ACTION_IDS.vehiclePickerlContact}
      onClick={() => onRecordContact(row)}
    >
      {t('pickerlDue.recordContact')}
    </Button>
  )
}

/** Names the site of an open §57a order elsewhere, so the menu entry "open order" is not a surprise. */
function PickerlCardOrderSite({ order }: { order: PickerlDueRow['openPickerlOrder'] }) {
  const { t } = useTranslation('vehicles')
  if (order?.is_active_site !== false || !order.site_name) return null
  return (
    <p className="text-xs text-muted-foreground" data-testid="pickerl-open-order-site">
      {t('pickerlDue.openOrderSite', { orderNumber: order.order_number, site: order.site_name })}
    </p>
  )
}

function PickerlPhoneCard({ emDash, ...props }: PickerlPhoneCardProps) {
  const { row } = props
  return (
    <div className="space-y-1 text-sm wrap-normal break-words" data-testid="pickerl-phone-card" data-pickerl-row={row.id}>
      <p className="font-medium">{row.customer}</p>
      <CustomerContactHintBadges hint={row.customerHint} />
      <p>{row.vehicle}</p>
      <PickerlCardPhone row={row} emDash={emDash} />
      {row.lastContactedAt ? (
        <PickerlContactCell
          contactedAt={row.lastContactedAt}
          channel={row.lastContactChannel}
          actorName={row.lastContactBy}
          note={row.lastContactNote}
          followUpOn={row.followUpOn}
          outcome={row.lastContactOutcome}
          emDash={emDash}
        />
      ) : null}
      <PickerlCardOrderSite order={row.openPickerlOrder} />
      <PickerlCardPrimaryAction {...props} />
    </div>
  )
}

/**
 * Column set of the phone cards (AUT-3660): the card block replaces the actions column and the "last contact"
 * details line. It cannot be hidden, so a `?cols=` link from the desktop keeps customer and phone on the card.
 */
export function toPickerlPhoneColumns(
  columns: ColumnDef<PickerlDueRow>[],
  props: Omit<PickerlPhoneCardProps, 'row'>,
): ColumnDef<PickerlDueRow>[] {
  return [
    ...columns
      .filter((column) => column.id !== 'actions')
      .map((column) => (column.id === 'lastContact' ? { ...column, meta: undefined } : column)),
    {
      id: 'phoneCard',
      enableSorting: false,
      enableHiding: false,
      meta: { mobile: 'details' },
      cell: ({ row }) => <PickerlPhoneCard row={row.original} {...props} />,
    },
  ]
}
