import { useEffect, useState } from 'react'
import { fetchPublicEstimateContact } from '@/api/public-estimate-approvals'

/** The workshop's phone for a link that only shows an error; an unknown link or a failure gives none. */
export function useErrorPagePhone(token: string, needed: boolean): string | null {
  const [phone, setPhone] = useState<string | null>(null)
  useEffect(() => {
    if (!needed) return
    const controller = new AbortController()
    fetchPublicEstimateContact(token, controller.signal).then(
      (contact) => {
        if (!controller.signal.aborted) setPhone(contact.phone)
      },
      () => undefined,
    )
    return () => controller.abort()
  }, [token, needed])
  return phone
}
