import { useState, type FormEvent } from 'react'

import { BillToCustomerPicker, type BillToCustomerPickerLabels } from '@/components/customers/BillToCustomerPicker'
import type { CustomerBlockOverridePayload } from '@/components/customers/CustomerBlockOverrideControl'
import { PayerBlockNotice } from '@/components/workshop/PayerBlockNotice'
import { Button } from '@/components/ui/button'
import { usePayerBlock } from '@/features/workshop/use-payer-block'

type Payer = { id: string; name: string } | null

/** Changes the recipient of a saved order; a blocked recipient can be saved with an exception. */
export function PayerEditorForm({
  orderId,
  customerId,
  value,
  pending,
  labels,
  exceptionLabel,
  onSave,
  onError,
}: {
  orderId: string
  customerId: string | undefined
  value: Payer
  pending: boolean
  labels: BillToCustomerPickerLabels
  exceptionLabel: string
  /** Saves the pick; a rejection that is not a payer block reaches onError. */
  onSave: (next: Payer, exception?: CustomerBlockOverridePayload) => Promise<void>
  onError: (error: unknown) => void
}) {
  const payerBlock = usePayerBlock(orderId, customerId)
  const [refused, setRefused] = useState<Payer>(null)

  const forgetRefusal = () => {
    payerBlock.reset()
    setRefused(null)
  }

  const save = async (next: Payer, exception?: CustomerBlockOverridePayload) => {
    try {
      await onSave(next, exception)
      // The form may stay open: an earlier refusal must not offer its payer again.
      forgetRefusal()
    } catch (error: unknown) {
      if (payerBlock.capture(error)) setRefused(next)
      else onError(error)
    }
  }

  const pick = (next: Payer) => {
    // Nobody else is stored: choosing the customer only takes back a refused pick.
    if (next === null && value === null) forgetRefusal()
    else void save(next)
  }

  const saveWithException = (event: FormEvent) => {
    event.preventDefault()
    void save(refused, payerBlock.override.payloadFor(true))
  }

  return (
    <form className="space-y-2" onSubmit={saveWithException}>
      <BillToCustomerPicker
        value={value}
        excludeId={customerId}
        noneInList
        disabled={pending}
        onChange={pick}
        labels={labels}
      />
      <PayerBlockNotice block={payerBlock} offerPicker={false} />
      {payerBlock.refusal && payerBlock.override.overrideEnabled && (
        <Button type="submit" className="min-h-11" disabled={pending}>
          {exceptionLabel}
        </Button>
      )}
    </form>
  )
}
