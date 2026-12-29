import { useState } from 'react'
import { useAccess } from '@/access/use-access'
import { usePayerAvailability, type PaidByThirdParty } from '@/api/payer-availability'
import { useFinanceSettings } from '@/api/useFinance'
import type { CostBearer } from '@/api/types'
import type { ScheduledOrderDecision } from './scheduled-order-choice'

type Recipient = { id: string; name: string }

const paidByThirdParty = (bearer: CostBearer): PaidByThirdParty | null =>
  bearer === 'WARRANTY' || bearer === 'GOODWILL' ? bearer : null

type Takeover = Pick<ScheduledOrderDecision, 'takesOver' | 'order'>

/**
 * The payer shown and picked. A taken-over appointment starts with its stored one; a pick counts only for the
 * order it was made on.
 */
function useBearerChoice(taken: Takeover['order']) {
  const orderId = taken?.id ?? null
  const [picked, setPicked] = useState<{ orderId: string | null; bearer: CostBearer } | null>(null)
  const stored = taken?.default_cost_bearer ?? 'CUSTOMER'
  const bearer = picked && picked.orderId === orderId ? picked.bearer : stored
  return {
    bearer,
    changed: bearer !== stored,
    select: (bearer: CostBearer) => setPicked({ orderId, bearer }),
    reset: () => setPicked(null),
  }
}

/** What the create sends: a takeover always names the shown payer, a new order only another one than the customer. */
function whoPaysPayload(bearer: CostBearer | null, recipient: Recipient | null, takesOver: boolean) {
  return {
    ...(bearer && (takesOver || bearer !== 'CUSTOMER') ? { defaultCostBearer: bearer } : {}),
    ...(recipient ? { billToCustomerId: recipient.id } : {}),
  }
}

/**
 * AUT-3911: "Wer zahlt?" at intake (with split invoicing) and another invoice recipient, such as an insurer.
 * Both are optional: a new order with untouched choices sends nothing. A takeover always sends the shown payer,
 * so "Kunde" replaces what the appointment stored.
 */
export function useIntakeWhoPays(
  vehicleId: string | undefined,
  { open, hidden, decision }: { open: boolean; hidden: boolean; decision: Takeover },
) {
  // Read only while the dialog is open, and only by who may read the settings: no refused request on any page.
  const canReadSettings = useAccess().permissions.has('finance.settings.read')
  const { data: settings } = useFinanceSettings(undefined, { enabled: open && !hidden && canReadSettings })
  const splitEnabled = !hidden && settings?.split_invoicing_enabled === true
  const choice = useBearerChoice(decision.takesOver ? decision.order : null)
  const { bearer } = choice
  const [recipient, setRecipient] = useState<Recipient | null>(null)
  const availability = usePayerAvailability(splitEnabled ? paidByThirdParty(bearer) : null, vehicleId)

  return {
    hidden,
    splitEnabled,
    bearer,
    select: choice.select,
    recipient,
    setRecipient,
    payerStatus: availability.data?.status,
    /** A choice that closing the dialog would lose (AUT-3921). */
    changed: (splitEnabled && choice.changed) || recipient !== null,
    payload: whoPaysPayload(splitEnabled ? bearer : null, hidden ? null : recipient, decision.takesOver),
    reset: () => {
      choice.reset()
      setRecipient(null)
    },
  }
}

export type IntakeWhoPaysState = ReturnType<typeof useIntakeWhoPays>
