import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useConfirmNewAddressConsent, useNewAddressConsent, type NewAddressField } from '@/api/customer-consent'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { translateEnumWithGenericFallback } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'

type Asked = { field: NewAddressField; address: string }

function PromptDialog({ customerId, asked, onClose }: { customerId: string; asked: Asked; onClose: () => void }) {
  const { t } = useTranslation('customers')
  const { data, isError } = useNewAddressConsent(customerId, asked.field, asked.address)
  const confirm = useConfirmNewAddressConsent(customerId)
  const pending = data?.pending ?? []
  const nothingToAsk = data !== undefined && pending.length === 0

  useEffect(() => {
    if (isError) toast.error(t('consent.newAddress.loadFailed'))
    if (isError || nothingToAsk) onClose()
  }, [isError, nothingToAsk, onClose, t])

  if (pending.length === 0) return null

  const agree = async () => {
    try {
      await confirm.mutateAsync(asked)
      toast.success(t('consent.saved'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('consent.failed')))
    }
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent data-testid='new-address-consent'>
        <AlertDialogHeader>
          <AlertDialogTitle>{asked.field === 'email' ? t('consent.newAddress.title.email') : t('consent.newAddress.title.phone')}</AlertDialogTitle>
          <AlertDialogDescription>
            <span className='block break-all font-medium text-foreground'>{asked.address}</span>
            {t('consent.newAddress.question')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className='space-y-1 text-sm'>
          {pending.map((item) => (
            <li key={`${item.company_name}|${item.purpose}|${item.channel}`}>
              {translateEnumWithGenericFallback('consentPurpose', item.purpose)} ·{' '}
              {translateEnumWithGenericFallback('consentChannel', item.channel)} · {item.company_name}
            </li>
          ))}
        </ul>
        <AlertDialogFooter className='max-sm:gap-2'>
          <AlertDialogCancel className='min-h-11'>{t('consent.newAddress.decline')}</AlertDialogCancel>
          <AlertDialogAction
            className='min-h-11'
            disabled={confirm.isPending}
            onClick={(event) => {
              event.preventDefault()
              void agree()
            }}
          >
            {t('consent.newAddress.agree')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/**
 * After a saved change of e-mail address or number (AUT-4700): asks once whether the customer agrees for the new one.
 * Closing without an answer records nothing, so there is no consent for it.
 */
export function useNewAddressConsentPrompt(customerId: string) {
  const canRecord = can(useAccess(), 'customer.consent.record')
  const [asked, setAsked] = useState<Asked | null>(null)
  const [close] = useState(() => () => setAsked(null))

  const askAfterSave = (field: string, address: string) => {
    if (!canRecord || (field !== 'email' && field !== 'phone') || !address.trim()) return
    setAsked({ field, address: address.trim() })
  }

  const prompt = asked ? <PromptDialog customerId={customerId} asked={asked} onClose={close} /> : null
  return { askAfterSave, prompt }
}
