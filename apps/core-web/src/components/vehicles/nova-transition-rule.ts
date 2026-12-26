import type { NovaCalculateRequest, NovaCalculateResponse } from '@/api/nova'

/** Request of the standard preview; empty dates are left out, so the API applies its defaults. */
export function standardNovaRequest(
  vehicleId: string,
  netPriceEuro: number,
  deliveryDate: string,
  contractDate: string,
): NovaCalculateRequest {
  return {
    vehicleId,
    netPriceEuro,
    ...(deliveryDate ? { taxableEventDate: deliveryDate } : {}),
    ...(contractDate ? { contractDate } : {}),
  }
}

/** The result under the tariff the user picked; without a pick it is the API's proposal. */
export function withChosenTariff(
  data: NovaCalculateResponse | undefined,
  tariffVersionId: string,
): NovaCalculateResponse | undefined {
  const option = data?.transitionRule?.options.find((entry) => entry.tariffVersionId === tariffVersionId)
  return data && option ? { ...data, ...option } : data
}
