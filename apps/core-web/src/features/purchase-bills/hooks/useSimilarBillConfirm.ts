import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { duplicateBillCheckQuery, type SimilarBillMatch } from '@/api/usePurchaseBillDuplicate'
import { billMatchAmount } from '../bill-utils'
import type { BillLine } from '../types'

type EnteredBill = {
  vendorId: string
  vendorInvoiceNumber: string
  invoiceDate: string
  documentTotal: string
  lines: BillLine[]
}

type Pending = { match: SimilarBillMatch; resolve: (createAnyway: boolean) => void }

/**
 * AUT-3253: asks before a bill is created that looks like an existing one. The check is fresh at submit time.
 * It is only a warning: if it cannot be loaded, creating goes on and the server still rejects the same number.
 */
export function useSimilarBillConfirm({ documentTotal, lines, ...bill }: EnteredBill) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState<Pending | null>(null)

  const confirm = async () => {
    const input = { ...bill, amount: billMatchAmount(documentTotal, lines) }
    const check = await queryClient.fetchQuery(duplicateBillCheckQuery(input)).catch(() => null)
    const match = check?.similar
    if (!match) return true
    return new Promise<boolean>((resolve) => setPending({ match, resolve }))
  }

  /** AUT-3262: the silent check before an automatic draft. Any match, or no answer, leaves creating to the user. */
  const isUnique = async () => {
    const input = { ...bill, amount: billMatchAmount(documentTotal, lines) }
    const check = await queryClient.fetchQuery(duplicateBillCheckQuery(input)).catch(() => null)
    return check !== null && !check.similar && !check.duplicate
  }

  const answer = (createAnyway: boolean) => {
    pending?.resolve(createAnyway)
    setPending(null)
  }

  return { match: pending?.match ?? null, confirm, isUnique, answer }
}
