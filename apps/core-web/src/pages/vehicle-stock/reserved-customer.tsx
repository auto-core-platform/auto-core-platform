import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { isVehicleSaleUnsupportedRole } from '@/features/actions/vehicle-stock-actions'

/** The customer a stock vehicle is reserved for, shaped like a picked customer. */
export function toReservedCustomer(vehicle: Pick<VehicleStockDetail, 'reserved_for_customer'> | undefined): Customer | null {
  const reserved = vehicle?.reserved_for_customer
  if (!reserved) return null
  return {
    id: reserved.id,
    first_name: reserved.first_name,
    last_name: reserved.last_name,
    company_name: reserved.company_name,
    type: reserved.company_name ? 'COMPANY' : 'PRIVATE',
    email: '',
  } as Customer
}

export function reservedCustomerName(customer: Customer): string {
  return customer.company_name?.trim() || `${customer.first_name} ${customer.last_name}`.trim()
}

/** Starts a new sale with the reserving customer as buyer, once. Later buyer changes are never overwritten. */
export function useReservedBuyerPrefill(
  existing: unknown,
  vehicle: VehicleStockDetail | undefined,
  setCustomer: (customer: Customer) => void,
  setBuyerIsConsumer: (isConsumer: boolean) => void,
) {
  const prefilled = useRef(false)
  useEffect(() => {
    const customer = toReservedCustomer(vehicle)
    if (existing || !customer || prefilled.current) return
    prefilled.current = true
    setCustomer(customer)
    setBuyerIsConsumer(customer.type === 'PRIVATE')
  }, [existing, vehicle, setCustomer, setBuyerIsConsumer])
}

export function VehicleSaleReservedHint({ vehicle, isDraft }: { vehicle: VehicleStockDetail | undefined; isDraft: boolean }) {
  const { t } = useTranslation('vehicleStock')
  const customer = toReservedCustomer(vehicle)
  if (!customer || !isDraft) return null
  return (
    <p className="text-xs text-muted-foreground">
      {t('sale.reservedBuyerHint', { name: reservedCustomerName(customer) })}
    </p>
  )
}

/** Direct link to the sale of a new or demo vehicle: explain the refusal instead of a failing autosave. */
export function VehicleSaleUnsupportedNotice({ vehicle }: { vehicle: VehicleStockDetail | undefined }) {
  const { t } = useTranslation('vehicleStock')
  if (!isVehicleSaleUnsupportedRole(vehicle)) return null
  return (
    <div role="alert" data-testid="sale-unsupported-role" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
      <p className="font-medium">{t('sale.unsupportedRole.title')}</p>
      <p className="text-muted-foreground">{t('sale.unsupportedRole.body')}</p>
    </div>
  )
}
