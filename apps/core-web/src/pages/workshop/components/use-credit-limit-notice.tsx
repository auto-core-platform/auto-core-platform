import * as React from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { getErrorMessage } from '@/api/api-error'
import type { WorkshopOrder } from '@/api/types'
import { confirmWorkshopCreditLimit, fetchWorkshopCreditLimit, type WorkshopCreditLimitCheck } from '@/api/workshop/credit-limit'
import { workshopKeys } from '@/api/workshop/keys'
import type { DocumentNotice } from '@/components/document/DocumentNotices'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { Button } from '@/components/ui/button'
import { canUpdateWorkshopOrder } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import { createWorkOrderCreditLimitActions } from '@/features/actions/work-order-credit-limit-actions'
import { askCreditLimitReason, isCreditLimitWarningOpen } from '@/features/credit-limit/credit-limit-warning-store'
import { creditPayersOf } from '@/features/workshop/credit-limit-ask'

export const CREDIT_LIMIT_NOTICE_ID = 'credit-limit'

/** Whether a payer is new above the limit, or further above it than before. */
function grew(before: WorkshopCreditLimitCheck, after: WorkshopCreditLimitCheck): boolean {
  return after.payers.some((payer) => {
    const earlier = before.payers.find((other) => other.payerId === payer.payerId)
    return Number(payer.documentAmount) > Number(earlier?.documentAmount ?? 0)
  })
}

/**
 * AUT-4907: the adviser's hint on a released order that goes above a credit limit, e.g. after work a mechanic added.
 * When it happens while the page is open, the reason is asked for right away.
 */
export function useCreditLimitNotice(order: WorkshopOrder): DocumentNotice[] {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const inShop = order.status === 'INTAKE' || order.status === 'IN_PROGRESS'
  const allowed = canUpdateWorkshopOrder(access)
  // Lines, cost bearers and payer decide the amount: any change of them asks the server again.
  const basis = JSON.stringify([order.customer_id, order.bill_to_customer_id, order.tasks])
  const queryKey = [...workshopKeys.detail(order.id), 'credit-limit', basis] as const
  const { data, isPlaceholderData, refetch } = useQuery({
    queryKey,
    queryFn: () => fetchWorkshopCreditLimit(order.id),
    enabled: allowed && inShop,
    placeholderData: keepPreviousData,
  })
  const { mutate } = useMutation({
    mutationKey: ['workshop', 'order', 'credit-limit-confirm'],
    mutationFn: (reason: string) => confirmWorkshopCreditLimit(order.id, reason),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...workshopKeys.detail(order.id), 'credit-limit'] }),
    onError: (error) => toast.error(getErrorMessage(error, t('orderPage.creditLimit.failed'))),
  })

  const ask = React.useCallback(
    async (check: WorkshopCreditLimitCheck) => {
      const reason = await askCreditLimitReason(order.id, creditPayersOf(check))
      if (reason) mutate(reason)
    },
    [order.id, mutate],
  )

  const seen = React.useRef<WorkshopCreditLimitCheck | null>(null)
  React.useEffect(() => {
    if (!data || isPlaceholderData) return
    const before = seen.current
    seen.current = data
    if (before && grew(before, data) && !isCreditLimitWarningOpen()) void ask(data)
  }, [data, isPlaceholderData, ask])

  const actions = React.useMemo(() => createWorkOrderCreditLimitActions(t), [t])
  const record = React.useMemo(() => ({ orderId: order.id, inShop }), [order.id, inShop])
  const open = React.useCallback(async () => {
    const { data: current } = await refetch()
    if (current?.payers.length) await ask(current)
    else toast.info(t('orderPage.creditLimit.none'))
  }, [refetch, ask, t])
  const runContext = React.useMemo(() => ({ navigate, page: { open: () => void open() } }), [navigate, open])
  useRegistryActionParam(actions, record, runContext, access)

  if (!allowed || !inShop || !data?.payers.length) return []
  return [
    {
      id: CREDIT_LIMIT_NOTICE_ID,
      tone: 'warning',
      content: (
        <span className="flex min-h-8 items-center gap-2 font-medium" data-testid="order-credit-limit">
          <CircleAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />
          {t('orderPage.creditLimit.notice')}
        </span>
      ),
      action: (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={SIDE_ACTION}
          data-action-id={ENTITY_ACTION_IDS.workOrderConfirmCreditLimit}
          onClick={() => void ask(data)}
        >
          {t('orderPage.creditLimit.confirm')}
        </Button>
      ),
    },
  ]
}
