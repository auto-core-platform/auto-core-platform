import { Building2, User } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { Customer } from '@/api/types'
import { DataTablePendingIcon, InteractionErrorMarker, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'

export function CustomerIconCell({ customer }: { customer: Customer }) {
  const { t } = useTranslation('common')
  if (isDataTablePendingRow(customer)) return <DataTablePendingIcon label={t('dataTable.loading.pendingRow')} />
  const Icon = customer.type === 'COMPANY' ? Building2 : User
  return <Icon className="h-4 w-4 text-muted-foreground" />
}

/** Name cell; a failed create keeps the entered name and shows the marker with Dismiss only. */
export function CustomerNameCell({ customer, onDismiss }: { customer: Customer; onDismiss: (localId: string) => void }) {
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
      {failure ? <InteractionErrorMarker message={failure} onDismiss={() => onDismiss(customer.id)} /> : null}
    </div>
  )
}
