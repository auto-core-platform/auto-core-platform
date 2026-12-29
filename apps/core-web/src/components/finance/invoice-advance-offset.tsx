import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { isSettleableStatus } from '@/components/finance/invoice-settlement-state'
import { useAdvanceCandidates, useOffsetCustomerAdvance, type AdvanceCandidate } from '@/api/useCustomerAdvances'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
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

function OffsetRows({ invoiceId }: { invoiceId: string }) {
  const { t } = useTranslation('finance')
  const { data } = useAdvanceCandidates(invoiceId, true)
  const offset = useOffset(invoiceId, data)
  if (!data?.length) return null
  return (
    <div className="border-t pt-2 first:border-t-0 first:pt-0" data-testid="invoice-advance-offset">
      <h3 className="font-medium">{t('receivables.advances.offerTitle')}</h3>
      <ul>
        {data.map((advance) => (
          <li key={advance.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
            <span className="min-w-0 break-words">
              {[formatIsoDateOnlyLocalized(advance.receivedOn), formatCurrency(advance.remainingAmount), advance.referenceText]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <RegistryActionByIdButton
              className={SIDE_ACTION}
              size="sm"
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
    </div>
  )
}

function useOffersAdvances(invoiceStatus: string) {
  return can(useAccess(), 'invoice.transfer.record') && isSettleableStatus(invoiceStatus)
}

/** The credits the member can use for this invoice. */
export function useInvoiceAdvances(invoiceId: string, invoiceStatus: string): AdvanceCandidate[] {
  return useAdvanceCandidates(invoiceId, useOffersAdvances(invoiceStatus)).data ?? []
}

/** AUT-2925: offers the customer's credit without an invoice on an open invoice. */
export function InvoiceAdvanceOffset({ invoiceId, invoiceStatus }: { invoiceId: string; invoiceStatus: string }) {
  if (!useOffersAdvances(invoiceStatus)) return null
  return <OffsetRows invoiceId={invoiceId} />
}
