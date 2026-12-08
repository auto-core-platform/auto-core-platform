import { useAuthSession } from '@/api/auth-session'

/** Tenant flag `tyreStorageReceiptEnabled`: off means no receipt action anywhere (page, timeline, Cmd+K). */
export function useTyreReceiptEnabled(): boolean {
  return useAuthSession().data?.tyreStorageReceiptEnabled === true
}
