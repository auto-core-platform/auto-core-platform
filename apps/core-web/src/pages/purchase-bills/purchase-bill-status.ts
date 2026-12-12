import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { PurchaseInvoice } from '@/api/types'

/**
 * Single status wording for a purchase bill (list, phone cards, CSV, detail).
 * Posted bills read "Offen" or "Teilweise bezahlt"; every other status uses the default badge label (undefined).
 */
export function usePurchaseBillStatusLabel(): (invoice: Pick<PurchaseInvoice, 'status' | 'paid_amount'>) => string | undefined {
    const { t } = useTranslation('finance')
    return useCallback((invoice) => {
        if (invoice.status !== 'POSTED') return undefined
        return parseFloat(invoice.paid_amount) > 0 ? t('purchaseBills.list.statusPartiallyPaid') : t('purchaseBills.list.statusUnpaid')
    }, [t])
}
