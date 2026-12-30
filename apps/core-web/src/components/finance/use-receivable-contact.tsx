import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { ReceivableCustomerRow } from '@/api/receivables'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { createReceivableContactAction, receivableContactActionId } from '@/features/actions/receivables-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'

/** "Kontakt erfassen" of the customer list: the row buttons and Cmd+K run the same definition. */
export function useReceivableContact(rows: ReceivableCustomerRow[]) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [askedId, setAskedId] = useState<string | null>(null)
  const definitions = useMemo(() => [createReceivableContactAction(t)], [t])
  const record = useMemo(() => ({ customers: rows }), [rows])
  const context = useMemo(() => ({ open: setAskedId }), [])
  usePublishPageActions(definitions, record, context, access)
  const button = useCallback(
    (customerId: string) => (
      <RegistryActionByIdButton
        className='min-h-11'
        definitions={definitions}
        actionId={receivableContactActionId(customerId)}
        label={t('receivables.contact.record')}
        record={record}
        runContext={context}
        access={access}
      />
    ),
    [definitions, record, context, access, t],
  )
  return {
    button,
    asked: rows.find((row) => row.customerId === askedId) ?? null,
    close: () => setAskedId(null),
  }
}
