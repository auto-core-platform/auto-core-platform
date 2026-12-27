import * as React from 'react'

import { lookupInventorySku, type SimilarSkuItem } from '@/api/inventory'

type SkuCheck = { sku: string; itemId: string | null; inactive?: boolean; similar: SimilarSkuItem[] }

/**
 * Looks the part number up when the field is left; a failed lookup stays silent (the create still answers).
 * `match` is the similar part to name: one of the chosen brand first, which needs a confirmation (AUT-3130).
 */
export function useSkuCheck(brandId: number | undefined) {
    const [result, setResult] = React.useState<SkuCheck | null>(null)
    const [confirmedBrand, setConfirmedBrand] = React.useState<number | null | undefined>(undefined)
    const [confirmMissing, setConfirmMissing] = React.useState(false)
    const latest = React.useRef(0)
    const clear = React.useCallback(() => {
        latest.current += 1
        setResult(null)
        setConfirmedBrand(undefined)
        setConfirmMissing(false)
    }, [])
    const check = React.useCallback(async (raw: string) => {
        const sku = raw.trim()
        if (!sku) {
            clear()
            return
        }
        const request = ++latest.current
        const answer = await lookupInventorySku(sku).catch(() => null)
        // A newer edit, check or close supersedes this answer.
        if (request === latest.current) setResult(answer ? { sku, ...answer } : null)
    }, [clear])

    const brand = brandId ?? null
    const duplicate = result?.itemId ? { sku: result.sku, itemId: result.itemId, inactive: Boolean(result.inactive) } : null
    const similar = duplicate ? [] : (result?.similar ?? [])
    const sameBrandMatch = similar.find((item) => item.brandId === brand)
    const match = sameBrandMatch ?? similar[0] ?? null
    const sameBrand = Boolean(sameBrandMatch)
    const confirmed = sameBrand && confirmedBrand === brand
    const setConfirmed = (next: boolean) => {
        setConfirmedBrand(next ? brand : undefined)
        setConfirmMissing(false)
    }
    /** False (and marks the checkbox) while a same-brand match is unconfirmed. */
    const allowSubmit = () => {
        if (!sameBrand || confirmed) return true
        setConfirmMissing(true)
        return false
    }
    /** What the create sends along once confirmed. */
    const confirmation = confirmed ? { confirm_similar_sku: true } : {}
    return { duplicate, match, sameBrand, confirmed, confirmation, confirmMissing, setConfirmed, allowSubmit, check, clear }
}
