import { useEffect, useState, type ReactNode } from 'react'
import { useFormState, type Control, type UseFormSetFocus } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import type { Customer } from '@/api/types'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { hasMoreDetails, MORE_DETAILS_FIELDS } from './customer-more-details'
import { useCanEditPaymentTerms } from './use-can-edit-payment-terms'

interface CustomerMoreDetailsProps {
  control: Control<Partial<Customer>>
  setFocus: UseFormSetFocus<Partial<Customer>>
  /** The edited customer and the company's country decide whether the section starts open. */
  customer: Customer | undefined
  companyCountry: string
  children: ReactNode
}

/**
 * Collapsed "more details" section. Its fields stay mounted while closed, so their validation still runs;
 * the section opens by itself (and focuses the field) when one of them is invalid.
 */
export function CustomerMoreDetails({ control, setFocus, customer, companyCountry, children }: CustomerMoreDetailsProps) {
  const { t } = useTranslation('customers')
  const canEditPaymentTerms = useCanEditPaymentTerms()
  const [open, setOpen] = useState(() => hasMoreDetails(customer, companyCountry, { paymentTerms: canEditPaymentTerms }))
  const { errors, submitCount } = useFormState({ control })
  const firstError = MORE_DETAILS_FIELDS.find((name) => errors[name])
  const [focusRequest, setFocusRequest] = useState(0)

  // Every submit (also a repeated one with the same error) reopens the section and asks for focus.
  useEffect(() => {
    if (!firstError) return
    setOpen(true)
    setFocusRequest((n) => n + 1)
  }, [firstError, submitCount])

  // Focus once the section is no longer hidden.
  useEffect(() => {
    if (focusRequest > 0 && open && firstError) setFocus(firstError)
  }, [focusRequest, open, firstError, setFocus])

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="space-y-4">
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 rounded-md text-left text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRight className="h-4 w-4 transition-transform group-data-[state=open]:rotate-90" aria-hidden />
        {t('dialog.moreDetails')}
      </CollapsibleTrigger>
      <CollapsibleContent forceMount hidden={!open} className="space-y-4">
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}
