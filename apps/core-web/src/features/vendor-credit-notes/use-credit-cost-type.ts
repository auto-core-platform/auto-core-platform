import { useState } from 'react'
import { useVendorCreditCostTypeProposal, type VendorCreditCostType } from '@/api/vendor-credit-notes'

type Tax = Parameters<typeof useVendorCreditCostTypeProposal>[1]

/** Cost type of a new credit: what the bill proposes until the user picks one. Only a pick is sent. */
export function useCreditCostType(billId: string | undefined, tax: Tax) {
    const [picked, setPicked] = useState<VendorCreditCostType | undefined>(undefined)
    const { data, isLoading, error } = useVendorCreditCostTypeProposal(billId, tax)
    return {
        picked,
        setPicked,
        shown: picked === undefined ? (data?.cost_type ?? null) : picked,
        several: data?.several ?? false,
        isLoading,
        error,
    }
}
