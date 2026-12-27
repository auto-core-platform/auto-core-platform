import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useSiteDay } from '@/hooks/use-site-day'
import { selectSaleLoan } from './sale-loan'
import type { useVehicleSaleForm } from './useVehicleSaleForm'
import { buildVehicleSaleConfirmSummary, type VehicleSaleConfirmInput } from './vehicle-sale-confirm'

/** The text of the finalize confirmation for the sale as it is on the form right now. */
export function useVehicleSaleConfirmSummary(
  form: ReturnType<typeof useVehicleSaleForm>,
  sale: Pick<VehicleSaleConfirmInput, 'price' | 'tradeIn' | 'tradeInBank' | 'deposit' | 'openNotices' | 'taxScheme' | 'financing' | 'endingParties'> & {
    vehicle: VehicleSaleConfirmInput['vehicle'] & Parameters<typeof selectSaleLoan>[0]
  },
): string {
  const { t } = useTranslation('vehicleStock')
  const invoiceDay = useSiteDay()
  const { vehicle, price, tradeIn, tradeInBank, deposit, openNotices, taxScheme, financing, endingParties } = sale
  return useMemo(
    () =>
      buildVehicleSaleConfirmSummary(t, {
        vehicle,
        customer: form.customer,
        price,
        handoverDate: form.handoverDate,
        invoiceDay,
        buyerIsConsumer: form.buyerIsConsumer,
        garantieMonths: form.garantie.value,
        tradeIn,
        tradeInBank,
        deposit,
        openNotices,
        taxScheme,
        financing,
        endingParties,
        loanerReservations: selectSaleLoan(vehicle).reservations,
      }),
    [t, taxScheme, financing, endingParties, vehicle, openNotices, form.customer, price, form.handoverDate, invoiceDay, form.buyerIsConsumer, form.garantie.value, tradeIn, tradeInBank, deposit],
  )
}
