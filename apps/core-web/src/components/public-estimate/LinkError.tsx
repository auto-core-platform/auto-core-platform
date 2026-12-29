import { useEffect, useState } from 'react'
import { fetchPublicEstimateContact } from '@/api/public-estimate-approvals'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { WorkshopCallButton } from './WorkshopCallButton'

/** A link that only shows an error still offers the workshop's phone; an unknown link or a failure gives none. */
export function LinkError({ token, message }: { token: string; message: string }) {
  const [phone, setPhone] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    fetchPublicEstimateContact(token, controller.signal).then(
      (contact) => {
        if (!controller.signal.aborted) setPhone(contact.phone)
      },
      () => undefined,
    )
    return () => controller.abort()
  }, [token])

  return (
    <div className='space-y-3'>
      <Alert variant='destructive'>
        <AlertDescription>{message}</AlertDescription>
      </Alert>
      <WorkshopCallButton phone={phone} />
    </div>
  )
}
