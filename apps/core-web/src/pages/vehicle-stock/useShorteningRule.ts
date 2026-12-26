import { useTranslation } from 'react-i18next'
import { useAuthSession } from '@/api/auth-session'
import type { VehicleStockDetail } from '@/api/vehicle-stock'
import { negotiatedShorteningBlockReason } from '@/lib/vehicle-sale-warranty'
import type { VehicleSaleForm } from './useVehicleSaleForm'

/**
 * Why the one-year period cannot be agreed, by the seller's country: Austria needs a first registration
 * more than a year old, Germany only a used car. The server stays authoritative.
 */
export function useShorteningRule(form: VehicleSaleForm, vehicle: VehicleStockDetail | undefined) {
  const { t } = useTranslation('vehicleStock')
  const german = useAuthSession()?.data?.companyCountryIso === 'DE'
  if (german) {
    const newCar = vehicle?.inventory_role === 'NEW'
    const reason = !form.buyerIsConsumer
      ? t('sale.warranty.consumerOnly')
      : newCar
        ? t('sale.warranty.usedOnly')
        : null
    return { blockReason: reason, registrationMissing: false }
  }
  return {
    blockReason: negotiatedShorteningBlockReason({
      buyerIsConsumer: form.buyerIsConsumer,
      firstRegistrationDate: vehicle?.first_registration_date ?? null,
      handoverDate: form.handoverDate,
    }),
    registrationMissing: vehicle !== undefined && !vehicle.first_registration_date,
  }
}
