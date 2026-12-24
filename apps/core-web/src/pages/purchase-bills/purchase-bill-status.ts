import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { PurchaseInvoice } from '@/api/types'

/**
 * Single status wording for a purchase bill (list, phone cards, CSV, detail).
 * Posted bills read "Offen" or "Teilweise bezahlt" (AUT-2878: "Korrigiert" with a counter-entry, "Gegenbuchung" for the counter-entry); every other status uses the default badge label (undefined).
 */
export function usePurchaseBillStatusLabel(): (invoice: Pick<PurchaseInvoice, 'status' | 'paid_amount' | 'reverses_invoice_id' | 'reversals'>) => string | undefined {
    const { t } = useTranslation('finance')
    return useCallback((invoice) => {
        if (invoice.status !== 'POSTED') return undefined
        if (invoice.reverses_invoice_id) return t('purchaseBills.list.statusCounterEntry')
        if ((invoice.reversals?.length ?? 0) > 0) return t('purchaseBills.list.statusReversed')
        return parseFloat(invoice.paid_amount) > 0 ? t('purchaseBills.list.statusPartiallyPaid') : t('purchaseBills.list.statusUnpaid')
    }, [t])
}
