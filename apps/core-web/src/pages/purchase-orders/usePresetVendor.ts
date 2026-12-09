import { useState } from 'react'
import type { Brand, Vendor } from '@/api/types'

/** Wizard state; a vendor taken from `?vendorId=` (once vendors have loaded) skips the brand step. */
export function usePresetVendor(vendors: Vendor[], vendorIdFromParams: string, selectedBrand: Brand | null) {
    const [dismissed, setDismissed] = useState(false)
    const [step, setStep] = useState(1)
    const presetVendor = dismissed || !vendorIdFromParams ? undefined : vendors.find((v) => v.id === vendorIdFromParams)
    const brandVendors = vendors.filter((v) => !selectedBrand || (v.supportedBrands ?? []).some((b: Brand) => b.id === selectedBrand.id))
    return {
        presetVendor,
        vendorStepVendors: presetVendor ? [presetVendor] : brandVendors,
        vendorStepBrand: presetVendor ? null : selectedBrand,
        step,
        setStep,
        showBrandStep: step === 1 && !presetVendor,
        showVendorStep: step === 2 || Boolean(presetVendor),
        dismissPreset: () => {
            setDismissed(true)
            setStep(1)
        },
    }
}
