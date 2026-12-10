import { Building2, User } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import type { Customer } from '@/api/types'
import { DataTablePendingIcon, InteractionErrorMarker, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'
import { parseEmailTakenCustomer } from './customer-email-taken'

export function CustomerIconCell({ customer }: { customer: Customer }) {
  const { t } = useTranslation('common')
  if (isDataTablePendingRow(customer)) return <DataTablePendingIcon label={t('dataTable.loading.pendingRow')} />
  const Icon = customer.type === 'COMPANY' ? Building2 : User
  return <Icon className="h-4 w-4 text-muted-foreground" />
}

type CustomerNameCellProps = {
  customer: Customer
  onDismiss: (localId: string) => void
  /** Reopens the create dialog with the entries of a create refused because the email is taken. */
  onEdit: (row: PendingCreateRow<Customer>) => void
}

/** Failed create: marker with Dismiss; when the email is taken it also links the existing customer and offers Edit. */
function CustomerCreateFailure({ customer, onDismiss, onEdit }: CustomerNameCellProps) {
  const { t } = useTranslation('customers')
  const row = customer as PendingCreateRow<Customer>
  const existing = parseEmailTakenCustomer(row.pendingError)
  return (
    <InteractionErrorMarker
      message={row.pendingFailure ?? ''}
      action={existing ? { label: t('dialog.editEntries'), onClick: () => onEdit(row) } : undefined}
      onDismiss={() => onDismiss(customer.id)}
    >
      {existing ? (
        <Button asChild variant="outline" size="sm" className="min-h-11">
          <Link to={`/customers/${existing.id}`}>{t('dialog.openExisting')}</Link>
        </Button>
      ) : null}
    </InteractionErrorMarker>
  )
}

/** Name cell; a failed create keeps the entered name and shows the failure marker. */
export function CustomerNameCell(props: CustomerNameCellProps) {
  const { customer } = props
  const failure = (customer as PendingCreateRow<Customer>).pendingFailure
  const isCompany = customer.type === 'COMPANY'
  const isRestricted = customer.legacy_restricted_at != null
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 font-medium">
        <span>{isCompany ? customer.company_name : `${customer.first_name} ${customer.last_name}`}</span>
        <CustomerBlockBadge blockLevel={customer.block_level} blockReason={customer.block_reason} />
        {isRestricted ? <StatusBadge status="RESTRICTED" /> : null}
      </div>
      {isCompany && (
        <div className="text-xs text-muted-foreground">
          {customer.first_name} {customer.last_name}
        </div>
      )}
      {failure ? <CustomerCreateFailure {...props} /> : null}
    </div>
  )
}
