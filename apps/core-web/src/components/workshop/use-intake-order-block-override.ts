import { useState } from 'react'
import { isLegacyOwner } from '@/access/legacy-roles'
import type { Customer } from '@/api/types'
import { useAuthSession } from '@/api/auth-session'
import type { IntakeCustomerMode, IntakeTab } from '@/features/workshop/intake-form'

export function useIntakeOrderBlockOverride(params: {
  activeTab: IntakeTab
  customerMode: IntakeCustomerMode
  vehicleCustomer?: Customer | null
  selectedCustomer?: Customer | null
}) {
  const activeRole = useAuthSession().data?.activeRole
  const [overrideEnabled, setOverrideEnabled] = useState(false)
  const [overrideReason, setOverrideReason] = useState('')

  const activeCustomer =
    params.activeTab === 'existing'
      ? (params.vehicleCustomer ?? null)
      : params.activeTab === 'new-vehicle' && params.customerMode === 'existing'
        ? (params.selectedCustomer ?? null)
        : null

  const blockedForOrders = activeCustomer?.block_level === 'ALL'
  const isOwner = isLegacyOwner(activeRole)
  const preventsSubmit =
    blockedForOrders && (!isOwner || !overrideEnabled || !overrideReason.trim())

  const overridePayload =
    blockedForOrders && overrideEnabled
      ? {
          overrideCustomerBlock: true,
          blockOverrideReason: overrideReason.trim(),
        }
      : {}

  const reset = () => {
    setOverrideEnabled(false)
    setOverrideReason('')
  }

  return {
    activeCustomer,
    blockedForOrders,
    isOwner,
    overrideEnabled,
    setOverrideEnabled,
    overrideReason,
    setOverrideReason,
    preventsSubmit,
    overridePayload,
    reset,
  }
}
