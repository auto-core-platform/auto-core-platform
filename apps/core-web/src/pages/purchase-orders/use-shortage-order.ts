import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useOrderShortages, type ShortageOrderInput } from '@/api/parts-requisitions'
import { useOtherBrandConfirm } from '@/features/vendor-brand/use-other-brand-confirm'
import { getErrorMessage } from '@/lib/error-utils'
import { alreadyOrderedLines, type AlreadyOrderedLine } from './already-ordered'

/**
 * Sends the order of one card at a time. Held above the cards: a search can hide the card while its order is sent,
 * and the result must still be shown (AUT-4406).
 */
export function useShortageOrder(onAlreadyOrdered: (lines: AlreadyOrderedLine[]) => void) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const { mutate, isPending } = useOrderShortages()
  const otherBrand = useOtherBrandConfirm()
  const [sentCardId, setSentCardId] = useState<string | null>(null)

  const send = (cardId: string, input: ShortageOrderInput) => {
    setSentCardId(cardId)
    onAlreadyOrdered([])
    mutate(input, {
      onSuccess: (purchaseOrder) => {
        toast.success(t(input.purchaseOrderId ? 'shortages.appended' : 'shortages.ordered', { orderNumber: purchaseOrder.order_number }))
        void navigate(`/purchase-orders/${purchaseOrder.id}`)
      },
      onError: (error) => {
        if (otherBrand.ask(error, () => send(cardId, { ...input, confirmOtherBrands: true }))) return
        const taken = alreadyOrderedLines(error)
        onAlreadyOrdered(taken)
        // The page notice names each existing order with its link, so no toast repeats it.
        if (taken.length === 0) toast.error(getErrorMessage(error, t('shortages.orderFailed')))
      },
    })
  }

  return { send, isPending, sendingCardId: isPending ? sentCardId : null, otherBrand }
}

export type ShortageOrder = ReturnType<typeof useShortageOrder>
