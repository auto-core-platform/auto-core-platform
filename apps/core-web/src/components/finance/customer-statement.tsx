import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { fetchCustomerStatementPdf, fetchCustomerStatements } from '@/api/customer-statement'
import { useCustomerReceivablesSummary, type ReceivablesSummary } from '@/api/receivables'
import { FinanceLocaleGate } from '@/components/finance/FinanceLocaleGate'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createCustomerStatementAction } from '@/features/actions/receivables-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { triggerBlobDownload } from '@/lib/download'
import { canReadReceivables } from '@/lib/receivables-access'

/** Downloads every statement of a customer, one PDF per legal entity. */
function useStatementDownload() {
  const { t } = useTranslation('finance')
  const [isLoading, setIsLoading] = useState(false)
  const context = useMemo(
    () => ({
      download: async (customerId: string) => {
        setIsLoading(true)
        try {
          const statements = await fetchCustomerStatements(customerId)
          if (statements.length === 0) toast.info(t('receivables.statement.none'))
          for (const { legalEntityId, filename } of statements) {
            try {
              triggerBlobDownload(await fetchCustomerStatementPdf(customerId, legalEntityId), filename)
            } catch (error) {
              toast.error(getErrorMessage(error, t('receivables.statement.failed')))
            }
          }
        } catch (error) {
          toast.error(getErrorMessage(error, t('receivables.statement.failed')))
        } finally {
          setIsLoading(false)
        }
      },
    }),
    [t],
  )
  return { context, isLoading }
}

/** "Kontoauszug" of one row of the customer tab. */
export function CustomerStatementButton({ customerId }: { customerId: string }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { context, isLoading } = useStatementDownload()
  return (
    <RegistryActionButton
      className='min-h-11'
      action={createCustomerStatementAction(t)}
      record={{ id: customerId }}
      runContext={context}
      access={access}
      loading={isLoading}
    />
  )
}

const hasSomethingToState = (summary: ReceivablesSummary): boolean =>
  summary.invoiceCount > 0 || summary.nonEurInvoiceCount > 0 || Number(summary.customerCredit ?? 0) > 0

/** Customer file: the button and its Cmd+K entry, only while there is something to state. */
export function CustomerFileStatement({ customerId }: { customerId: string }) {
  const access = useAccess()
  const summary = useCustomerReceivablesSummary(customerId, canReadReceivables(access))
  if (!summary.data || !hasSomethingToState(summary.data)) return null
  return (
    <FinanceLocaleGate>
      <CustomerFileStatementLoaded customerId={customerId} access={access} />
    </FinanceLocaleGate>
  )
}

function CustomerFileStatementLoaded({ customerId, access }: { customerId: string; access: Access }) {
  const { t } = useTranslation('finance')
  const { context, isLoading } = useStatementDownload()
  const record = useMemo(() => ({ id: customerId }), [customerId])
  const action = useMemo(() => createCustomerStatementAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  usePublishCurrentRecordActions('customer', record, definitions, context, access, action.label)
  return (
    <RegistryActionButton
      className='max-sm:min-h-11'
      action={action}
      record={record}
      runContext={context}
      access={access}
      loading={isLoading}
    />
  )
}
