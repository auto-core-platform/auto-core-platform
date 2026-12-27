import { Building2, User } from 'lucide-react'

import type { Customer } from '@/api/types'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { StatusBadge } from '@/components/status/StatusBadge'

export function CustomerIconCell({ customer }: { customer: Customer }) {
  const Icon = customer.type === 'COMPANY' ? Building2 : User
  return <Icon className="h-4 w-4 text-muted-foreground" />
}

/** Name cell: the name (company: contact below) with block and restriction badges. */
export function CustomerNameCell({ customer, searchHit }: { customer: Customer; searchHit?: string }) {
  const isCompany = customer.type === 'COMPANY'
  const isRestricted = customer.legacy_restricted_at != null
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 font-medium">
        <span>{isCompany ? customer.company_name : `${customer.first_name} ${customer.last_name}`}</span>
        <CustomerBlockBadge blockLevel={customer.block_level} blockReason={customer.block_reason} />
        {isRestricted ? <StatusBadge status="RESTRICTED" /> : null}
      </div>
      {/* A company without a contact person has no second line (AUT-2994). */}
      {isCompany && (customer.first_name || customer.last_name) && (
        <div className="text-xs text-muted-foreground">
          {customer.first_name} {customer.last_name}
        </div>
      )}
      {searchHit ? <div className="line-clamp-2 break-words text-xs text-muted-foreground">{searchHit}</div> : null}
    </div>
  )
}
