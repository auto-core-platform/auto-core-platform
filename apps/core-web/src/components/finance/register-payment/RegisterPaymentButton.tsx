import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createRegisterPaymentActions } from '@/features/actions/invoice-settlement-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { RegisterPaymentDialog } from './RegisterPaymentDialog'

type Props = { siteId: string; invoiceId: string; access: Access }

export function RegisterPaymentButton({ siteId, invoiceId, access }: Props) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  const action = createRegisterPaymentActions(t).takeRegisterPayment
  const record = useMemo(() => ({ id: invoiceId }), [invoiceId])
  const context = useMemo(() => ({ run: () => setOpen(true) }), [])
  const definitions = useMemo(() => [createRegisterPaymentActions(t).takeRegisterPayment], [t])
  usePublishCurrentRecordActions('invoice', record, definitions, context, access, '')

  return (
    <>
      <RegistryActionButton
        action={action}
        record={record}
        runContext={context}
        access={access}
        variant="default"
        className="max-sm:min-h-11"
      />
      {open ? <RegisterPaymentDialog siteId={siteId} invoiceId={invoiceId} onClose={() => setOpen(false)} /> : null}
    </>
  )
}
