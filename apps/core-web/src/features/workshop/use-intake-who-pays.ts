import { useState } from 'react'
import { useAccess } from '@/access/use-access'
import { usePayerAvailability, type PaidByThirdParty } from '@/api/payer-availability'
import { useFinanceSettings } from '@/api/useFinance'
import type { CostBearer } from '@/api/types'

type Recipient = { id: string; name: string }

const paidByThirdParty = (bearer: CostBearer): PaidByThirdParty | null =>
  bearer === 'WARRANTY' || bearer === 'GOODWILL' ? bearer : null

/**
 * AUT-3911: "Wer zahlt?" at intake (with split invoicing) and another invoice recipient, such as an insurer.
 * Both are optional: untouched, nothing is sent and the intake behaves as before.
 */
export function useIntakeWhoPays(vehicleId: string | undefined, { open, hidden }: { open: boolean; hidden: boolean }) {
  // Read only while the dialog is open, and only by who may read the settings: no refused request on any page.
  const canReadSettings = useAccess().permissions.has('finance.settings.read')
  const { data: settings } = useFinanceSettings(undefined, { enabled: open && !hidden && canReadSettings })
  const splitEnabled = !hidden && settings?.split_invoicing_enabled === true
  const [bearer, setBearer] = useState<CostBearer>('CUSTOMER')
  const [recipient, setRecipient] = useState<Recipient | null>(null)
  const availability = usePayerAvailability(splitEnabled ? paidByThirdParty(bearer) : null, vehicleId)

  return {
    hidden,
    splitEnabled,
    bearer,
    select: setBearer,
    recipient,
    setRecipient,
    payerStatus: availability.data?.status,
    payload: {
      ...(splitEnabled && bearer !== 'CUSTOMER' ? { defaultCostBearer: bearer } : {}),
      ...(!hidden && recipient ? { billToCustomerId: recipient.id } : {}),
    },
    reset: () => {
      setBearer('CUSTOMER')
      setRecipient(null)
    },
  }
}

export type IntakeWhoPaysState = ReturnType<typeof useIntakeWhoPays>
