import { useAuthSession } from '@/api/auth-session'

/** Tenant flag `tyreQrScanEnabled`: gates the label QR, every scan button and the Cmd+K action. */
export function useTyreQrScanEnabled(): boolean {
  return useAuthSession().data?.tyreQrScanEnabled === true
}
