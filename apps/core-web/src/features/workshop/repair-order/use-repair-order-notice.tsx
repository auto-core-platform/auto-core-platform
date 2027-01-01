import { useMemo } from 'react'
import { FileSignature } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import type { DocumentNotice } from '@/components/document/DocumentNotices'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createSignRepairOrderAction, createWaiveRepairOrderAction } from '@/features/actions/repair-order-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { askRepairOrderWaiver } from './ask-repair-order-waiver'
import { useRepairOrderParam } from './repair-order-param'
import { canSignRepairOrder, useOrderRepairOrder } from './use-order-repair-order'

export const REPAIR_ORDER_NOTICE_ID = 'repair-order'

function NoticeActions({ orderId, signable, required }: { orderId: string; signable: boolean; required: boolean }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const [, open] = useRepairOrderParam()
  const sign = useMemo(() => createSignRepairOrderAction(t), [t])
  const waive = useMemo(() => createWaiveRepairOrderAction(t), [t])
  const record = useMemo(() => ({ id: orderId, enabled: true }), [orderId])
  const runWaive = useStableRun(() => void askRepairOrderWaiver(orderId))
  const waiveContext = useMemo(() => ({ run: runWaive }), [runWaive])
  // The sign step is already published by the "⋯" menu of the order.
  const published = useMemo(() => (required ? [waive] : []), [required, waive])
  usePublishPageActions(published, record, waiveContext, access)
  return (
    <span className="flex flex-wrap gap-2">
      {signable ? (
        <RegistryActionButton
          action={sign}
          record={record}
          runContext={{ run: () => open('tablet') }}
          access={access}
          label={t('repairOrder.notice.sign')}
          size="sm"
          showIcon={false}
          className={SIDE_ACTION}
        />
      ) : null}
      {required ? (
        <RegistryActionButton
          action={waive}
          record={record}
          runContext={waiveContext}
          access={access}
          size="sm"
          showIcon={false}
          className={SIDE_ACTION}
        />
      ) : null}
    </span>
  )
}

/** The reminder while a signature is missing; with "required" the office can record why it continues without one. */
export function useRepairOrderNotice(order: Pick<WorkshopOrder, 'id' | 'status'>): DocumentNotice[] {
  const { t } = useTranslation('workshop')
  const { data } = useOrderRepairOrder(order.id)
  if (!data?.needed) return []
  const required = data.requirement === 'REQUIRED'
  return [
    {
      id: REPAIR_ORDER_NOTICE_ID,
      tone: 'warning',
      content: (
        <span className="flex min-h-8 items-center gap-2 font-medium" data-testid="order-repair-order-open">
          <FileSignature className="size-4 shrink-0 text-warning" aria-hidden="true" />
          {t(required ? 'repairOrder.notice.required' : 'repairOrder.notice.open')}
        </span>
      ),
      action: <NoticeActions orderId={order.id} signable={canSignRepairOrder(data, order.status)} required={required} />,
    },
  ]
}
