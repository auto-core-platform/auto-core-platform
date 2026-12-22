import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { duplicateBillCheckQuery, type DuplicateBillCheckInput, type SimilarBillMatch } from '@/api/usePurchaseBillDuplicate'

type Pending = { match: SimilarBillMatch; resolve: (createAnyway: boolean) => void }

/**
 * AUT-3253: asks before a bill is created that looks like an existing one. The check is fresh at submit time.
 * It is only a warning: if it cannot be loaded, creating goes on and the server still rejects the same number.
 */
export function useSimilarBillConfirm() {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState<Pending | null>(null)

  const confirm = async (input: DuplicateBillCheckInput) => {
    const check = await queryClient.fetchQuery(duplicateBillCheckQuery(input)).catch(() => null)
    const match = check?.similar
    if (!match) return true
    return new Promise<boolean>((resolve) => setPending({ match, resolve }))
  }

  const answer = (createAnyway: boolean) => {
    pending?.resolve(createAnyway)
    setPending(null)
  }

  return { match: pending?.match ?? null, confirm, answer }
}
