import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useUpdateCustomer } from '@/api/customers'
import { Checkbox } from '@/components/ui/checkbox'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { toastCustomerSaved } from '@/components/customers/customer-values'

type Props = {
  customer: { id: string; email?: string | null; contact_email_ok?: boolean }
}

/** Saves the flag; `pending` holds the clicked value until the customer is fresh, so the box never flips back. */
function useSaveEmailConfirmation(customerId: string) {
  const { t } = useTranslation('customers')
  const updateCustomer = useUpdateCustomer()
  const [pending, setPending] = useState<boolean | null>(null)

  const save = async (confirmed: boolean, seen: boolean) => {
    setPending(confirmed)
    try {
      const result = await updateCustomer.mutateAsync({
        id: customerId,
        data: { contact_email_ok: confirmed },
        seen: { contact_email_ok: seen },
      })
      toastCustomerSaved(result, t('detail.updated'), t('conflict.kept'))
    } catch (error) {
      toast.error(getPermissionAwareErrorMessage(error, t('detail.updateFailed')))
    } finally {
      setPending(null)
    }
  }

  return { pending, save }
}

/**
 * The advisor's confirmation that the address is for order communication (ADR-0025 §8), next to the address. A changed
 * address loses it on the server; the box then asks again. Roles without write access only read the state.
 */
export function CustomerEmailConfirmation({ customer }: Props) {
  const { t } = useTranslation('customers')
  const canEdit = can(useAccess(), 'customer.update')
  const { pending, save } = useSaveEmailConfirmation(customer.id)
  const email = customer.email?.trim() ?? ''
  const [firstEmail] = useState(email)
  const confirmed = pending ?? customer.contact_email_ok === true

  if (!email) return null

  if (!canEdit) {
    return (
      <p className='text-xs text-muted-foreground' data-testid='customer-email-confirmation'>
        {confirmed ? t('detail.emailConfirmation.confirmed') : t('detail.emailConfirmation.unconfirmed')}
      </p>
    )
  }

  const openLabel = email === firstEmail ? t('detail.emailConfirmation.confirm') : t('detail.emailConfirmation.confirmNew')
  return (
    <label className='flex min-h-11 cursor-pointer items-center gap-2 text-sm' data-testid='customer-email-confirmation'>
      <Checkbox checked={confirmed} disabled={pending !== null} onCheckedChange={(next) => void save(next === true, confirmed)} />
      <span>{confirmed ? t('detail.emailConfirmation.confirmed') : openLabel}</span>
    </label>
  )
}
