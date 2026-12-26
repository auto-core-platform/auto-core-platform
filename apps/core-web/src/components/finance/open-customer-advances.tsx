import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useOpenCustomerAdvances, usePayBackCustomerAdvance, type CustomerAdvance } from '@/api/useCustomerAdvances'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { advancePayBackId, createCustomerAdvancePayBackAction } from '@/features/actions/customer-advance-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'

/** The row buttons and Cmd+K run the same definition. */
function usePayBack(advances: CustomerAdvance[] | undefined) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { mutateAsync, isPending, variables } = usePayBackCustomerAdvance()
  const definitions = useMemo(() => [createCustomerAdvancePayBackAction(t)], [t])
  const record = useMemo(() => ({ advances: advances ?? [] }), [advances])
  const context = useMemo(
    () => ({
      payBack: async (id: string, reference: string) => {
        try {
          await mutateAsync({ id, reference })
          toast.success(t('receivables.advances.paidBack'))
        } catch (error) {
          toast.error(getErrorMessage(error, t('receivables.advances.payBackFailed')))
        }
      },
    }),
    [mutateAsync, t],
  )
  usePublishPageActions(definitions, record, context, access)
  return { access, definitions, record, context, pendingId: isPending ? variables?.id : undefined }
}

function AdvanceRow({ advance, payBack }: { advance: CustomerAdvance; payBack: ReturnType<typeof usePayBack> }) {
  const { t } = useTranslation('finance')
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t py-2">
      <div className="min-w-0">
        <Link
          to={APP_ROUTE_PATHS.customerDetail.replace(':id', advance.customerId)}
          className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
        >
          {advance.customerName}
        </Link>
        <p className="break-words text-muted-foreground">
          {[formatIsoDateOnlyLocalized(advance.receivedOn), advance.referenceText].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {advance.due ? <Badge variant="destructive">{t('receivables.advances.due')}</Badge> : null}
        <span className="font-medium tabular-nums">{formatCurrency(advance.remainingAmount)}</span>
        <RegistryActionByIdButton
          className="min-h-11"
          variant="outline"
          definitions={payBack.definitions}
          actionId={advancePayBackId(advance.id)}
          label={t('receivables.advances.payBack')}
          record={payBack.record}
          runContext={payBack.context}
          access={payBack.access}
          loading={payBack.pendingId === advance.id}
        />
      </div>
    </li>
  )
}

function NoAdvances({ failed }: { failed: boolean }) {
  const { t } = useTranslation('finance')
  if (failed) {
    return (
      <p className="py-2 text-destructive" role="alert">
        {t('receivables.advances.failed')}
      </p>
    )
  }
  return <p className="py-2 text-muted-foreground">{t('receivables.advances.empty')}</p>
}

/** AUT-2925: money received without an invoice is an open item until it is assigned or paid back. */
export function OpenCustomerAdvances() {
  const { t } = useTranslation('finance')
  const { data, isError } = useOpenCustomerAdvances()
  const payBack = usePayBack(data)
  if (!data && !isError) return null
  const total = (data ?? []).reduce((sum, advance) => sum + Number(advance.remainingAmount), 0)
  const due = (data ?? []).filter((advance) => advance.due).length
  return (
    <Card data-testid="open-customer-advances">
      <CardContent className="py-2 text-sm">
        {data?.length ? (
          <details open={due > 0}>
            <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 font-medium">
              <span>{t('receivables.advances.title')}</span>
              <span className="text-muted-foreground">
                {t('receivables.advances.summary', { count: data.length, total: formatCurrency(total) })}
              </span>
              {due ? <Badge variant="destructive">{t('receivables.advances.dueCount', { count: due })}</Badge> : null}
            </summary>
            <ul>
              {data.map((advance) => (
                <AdvanceRow key={advance.id} advance={advance} payBack={payBack} />
              ))}
            </ul>
          </details>
        ) : (
          <NoAdvances failed={isError} />
        )}
      </CardContent>
    </Card>
  )
}
