import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createRegisterPaymentActions } from '@/features/actions/invoice-settlement-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { RegisterPaymentDialog } from './RegisterPaymentDialog'

type Props = {
  siteId: string
  invoiceId: string
  access: Access
  /** False once nothing is open: the button goes, a running dialog stays until its receipt is done. */
  visible?: boolean
  /** Shown under the button. */
  children?: ReactNode
}

export function RegisterPaymentButton({ siteId, invoiceId, access, visible = true, children }: Props) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  const action = createRegisterPaymentActions(t).takeRegisterPayment
  const record = useMemo(() => ({ id: invoiceId }), [invoiceId])
  const context = useMemo(() => ({ run: () => setOpen(true) }), [])
  const definitions = useMemo(
    () => (visible ? [createRegisterPaymentActions(t).takeRegisterPayment] : []),
    [t, visible],
  )
  usePublishCurrentRecordActions('invoice', record, definitions, context, access, '')

  return (
    <>
      {visible ? (
        <div className="flex flex-col items-end gap-1 max-sm:items-stretch">
          <RegistryActionButton
            action={action}
            record={record}
            runContext={context}
            access={access}
            variant="default"
            className="max-sm:min-h-11"
          />
          {children}
        </div>
      ) : null}
      {open ? <RegisterPaymentDialog siteId={siteId} invoiceId={invoiceId} onClose={() => setOpen(false)} /> : null}
    </>
  )
}
