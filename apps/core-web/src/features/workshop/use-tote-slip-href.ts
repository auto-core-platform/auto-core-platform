import { useOptionalAuth } from '@/auth/AuthProvider'
import { toteSlipHref } from './tote-slip'

/** Tote slip link of a pick booked now: the signed-in user is the one who staged the parts. */
export function useToteSlipHref(orderId: string | null, mechanicName: string | null | undefined) {
  const stagedBy = useOptionalAuth()?.user?.displayName
  return (toteLabel: string) => toteSlipHref(orderId ?? '', mechanicName, toteLabel, stagedBy)
}
