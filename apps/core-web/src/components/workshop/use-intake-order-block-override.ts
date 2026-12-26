import { useState } from 'react'
import { isLegacyOwner } from '@/access/legacy-roles'
import type { Customer } from '@/api/types'
import { useAuthSession } from '@/api/auth-session'
import type { IntakeCustomerMode, IntakeTab } from '@/features/workshop/intake-form'
import { usePayerBlock } from '@/features/workshop/use-payer-block'

export function useIntakeOrderBlockOverride(params: {
  activeTab: IntakeTab
  customerMode: IntakeCustomerMode
  vehicleCustomer?: Customer | null
  selectedCustomer?: Customer | null
  orderVehicle?: { id: string } | null
  scheduledOrderId?: string
}) {
  const activeRole = useAuthSession().data?.activeRole
  const [overrideEnabled, setOverrideEnabled] = useState(false)
  const [overrideReason, setOverrideReason] = useState('')

  const activeCustomer =
    params.activeTab !== 'new-vehicle'
      ? (params.vehicleCustomer ?? null)
      : params.customerMode === 'existing'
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

  // AUT-4624: a refused payer belongs to this vehicle, customer and appointment.
  const payer = usePayerBlock(
    `${params.orderVehicle?.id ?? ''}:${activeCustomer?.id ?? ''}:${params.scheduledOrderId ?? ''}`,
    activeCustomer?.id,
  )

  const reset = () => {
    setOverrideEnabled(false)
    setOverrideReason('')
    payer.reset()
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
    overridePayload: { ...overridePayload, ...payer.payload },
    payer,
    reset,
  }
}
