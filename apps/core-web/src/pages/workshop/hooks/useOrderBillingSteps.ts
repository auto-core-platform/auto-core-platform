import { useInternalOrderClose } from './useInternalOrderClose'
import { useSupplementaryBilling } from './useSupplementaryBilling'

/** The order's billing steps that ask before they run. */
export function useOrderBillingSteps(orderId: string) {
  return { supplementary: useSupplementaryBilling(orderId), internalClose: useInternalOrderClose(orderId) }
}
