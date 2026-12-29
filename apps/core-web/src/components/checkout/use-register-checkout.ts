import { useEffect, useRef, useState } from 'react'
import {
  cancelRegisterPayment,
  openRegisterPayment,
  payRegisterPayment,
  type PayRegisterPaymentInput,
  type RegisterPayment,
} from '@/api/register-payments'
import {
  readPaymentForm,
  type PaymentFormValues,
} from '@/components/finance/register-payment/register-payment-form'
import { generateId } from '@/lib/id'

const LINE = 'checkout'

/**
 * Cash and card at ACP's register. The movement is opened once the invoice exists and is kept for a retry, so a
 * repeated confirmation replays the same booking; one that took no money is cancelled with the dialog.
 */
export function useRegisterCheckout(siteId: string, amountToPay: string, registerIds: string[]) {
  const [chosen, setRegister] = useState<string>()
  const registerId = chosen ?? registerIds[0]
  const [typed, setTyped] = useState<Omit<PaymentFormValues, 'amounts'>>({
    method: 'CASH',
    cashPart: '',
    cashGiven: '',
    amlConfirmed: false,
  })
  const values: PaymentFormValues = { ...typed, amounts: { [LINE]: amountToPay } }
  const summary = readPaymentForm([{ id: LINE, outstanding: amountToPay, cashPaid: '0.00' }], values)
  const movement = useRef<{ registerId: string; id: string } | null>(null)
  /** The request that may have reached the server without an answer. */
  const sent = useRef<PayRegisterPaymentInput | null>(null)
  const paid = useRef(false)

  const cancel = () => {
    const open = movement.current
    movement.current = null
    sent.current = null
    // A booked movement refuses the cancel; a forgotten draft is cancelled by ACP's job.
    if (open && !paid.current) void cancelRegisterPayment(siteId, open.id).catch(() => undefined)
  }
  const cancelRef = useRef(cancel)
  useEffect(() => {
    cancelRef.current = cancel
  })
  useEffect(() => () => cancelRef.current(), [])

  const open = async (invoiceId: string) => {
    if (movement.current && movement.current.registerId !== registerId) cancel()
    if (!movement.current) {
      const started = await openRegisterPayment(siteId, registerId!, {
        idempotencyKey: generateId(),
        invoiceIds: [invoiceId],
      })
      movement.current = { registerId: registerId!, id: started.id }
    }
    return movement.current.id
  }

  const book = async (input: PayRegisterPaymentInput): Promise<RegisterPayment> => {
    const payment = await payRegisterPayment(siteId, movement.current!.id, input)
    paid.current = true
    return payment
  }

  return {
    registerId,
    setRegister,
    values,
    update: (patch: Partial<PaymentFormValues>) => setTyped((current) => ({ ...current, ...patch })),
    summary,
    pay: async (invoiceId: string) => {
      await open(invoiceId)
      const input = { ...summary.request, lines: [{ invoiceId, amount: amountToPay }] }
      sent.current = input
      return book(input)
    },
    /** A payment whose answer was lost: the same request again returns its entry and receipt. */
    replay: () => (sent.current && movement.current ? book(sent.current) : null),
  }
}
