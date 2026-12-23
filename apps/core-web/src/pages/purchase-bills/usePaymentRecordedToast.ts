import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { listOriginState, nextListId } from '@/lib/list-origin'
import { usePayablesOrigin } from './usePayablesOrigin'

/** Long enough to reach the "next bill" button. */
const NEXT_BILL_TOAST_MS = 10_000

/** Success toast of a recorded payment; after the payables list it offers the next bill of that list. */
export function usePaymentRecordedToast(invoiceId: string) {
    const { t } = useTranslation('finance')
    const navigate = useNavigate()
    const origin = usePayablesOrigin()
    return () => {
        const message = t('purchaseBills.payment.recorded')
        const nextId = origin && nextListId(origin, invoiceId)
        if (!origin || !nextId) {
            toast.success(message)
            return
        }
        toast.success(message, {
            duration: NEXT_BILL_TOAST_MS,
            action: {
                label: t('purchaseBills.payment.nextBill'),
                onClick: () =>
                    navigate(APP_ROUTE_PATHS.purchaseBillDetail.replace(':id', nextId), { state: listOriginState(origin) }),
            },
        })
    }
}
