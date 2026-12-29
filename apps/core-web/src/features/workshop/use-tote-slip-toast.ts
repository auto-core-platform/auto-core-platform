import { useNavigate } from 'react-router-dom'
import { useOptionalAuth } from '@/auth/AuthProvider'
import { toteSlipHref, toteSlipToastOptions } from './tote-slip'

/** Success toast of a pick booked now, linking to its tote slip: the signed-in user is the one who staged the parts. */
export function useToteSlipToast(orderId: string | null, mechanicName: string | null | undefined) {
  const navigate = useNavigate()
  const stagedBy = useOptionalAuth()?.user?.displayName
  return (label: string, toteLabel: string) =>
    toteSlipToastOptions(label, navigate, toteSlipHref(orderId ?? '', mechanicName, toteLabel, stagedBy))
}
