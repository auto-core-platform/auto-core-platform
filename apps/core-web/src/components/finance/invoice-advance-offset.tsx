import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { isSettleableStatus } from '@/components/finance/invoice-settlement-state'
import { useAdvanceCandidates, useOffsetCustomerAdvance, type AdvanceCandidate } from '@/api/useCustomerAdvances'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { advanceOffsetId, createAdvanceOffsetAction, type OffsettableAdvance } from '@/features/actions/customer-advance-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'
import { viennaToday } from '@/lib/remaining-days'

function useOffset(invoiceId: string, candidates: AdvanceCandidate[] | undefined) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { mutateAsync, isPending, variables } = useOffsetCustomerAdvance(invoiceId)
  const definitions = useMemo(() => [createAdvanceOffsetAction(t)], [t])
  const record = useMemo(() => ({ candidates: candidates ?? [] }), [candidates])
  const context = useMemo(
    () => ({
      offset: async (advance: OffsettableAdvance) => {
        try {
          await mutateAsync({ advanceId: advance.id, bookingDate: viennaToday(), amount: advance.suggestedAmount })
          toast.success(t('receivables.advances.offsetDone'))
        } catch (error) {
          toast.error(getErrorMessage(error, t('receivables.advances.offsetFailed')))
        }
      },
    }),
    [mutateAsync, t],
  )
  usePublishPageActions(definitions, record, context, access)
  return { access, definitions, record, context, pendingId: isPending ? variables?.advanceId : undefined }
}

function OffsetCard({ invoiceId }: { invoiceId: string }) {
  const { t } = useTranslation('finance')
  const { data } = useAdvanceCandidates(invoiceId, true)
  const offset = useOffset(invoiceId, data)
  if (!data?.length) return null
  return (
    <Card data-testid="invoice-advance-offset">
      <CardHeader>
        <CardTitle className="text-base">{t('receivables.advances.offerTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm">
        <ul>
          {data.map((advance) => (
            <li key={advance.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2">
              <span className="min-w-0 break-words">
                {[formatIsoDateOnlyLocalized(advance.receivedOn), formatCurrency(advance.remainingAmount), advance.referenceText]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <RegistryActionByIdButton
                className="min-h-11"
                variant="outline"
                definitions={offset.definitions}
                actionId={advanceOffsetId(advance.id)}
                label={t('receivables.advances.offsetAmount', { amount: formatCurrency(advance.suggestedAmount) })}
                record={offset.record}
                runContext={offset.context}
                access={offset.access}
                loading={offset.pendingId === advance.id}
              />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

/** AUT-2925: offers the customer's credit without an invoice on an open invoice. */
export function InvoiceAdvanceOffset({ invoiceId, invoiceStatus }: { invoiceId: string; invoiceStatus: string }) {
  const allowed = can(useAccess(), 'invoice.transfer.record')
  if (!allowed || !isSettleableStatus(invoiceStatus)) return null
  return <OffsetCard invoiceId={invoiceId} />
}
