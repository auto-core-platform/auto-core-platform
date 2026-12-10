import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAddNoticeTasks, type OpenVehicleNoticesResponse } from '@/api/vehicle-notices'
import { getErrorMessage } from '@/lib/error-utils'

export type OpenCampaignRow = OpenVehicleNoticesResponse['data'][number]

/** A campaign can go straight onto the open order of its vehicle while no order has it planned yet. */
export function isPlannableOnOpenOrder(row: OpenCampaignRow): boolean {
  return row.status === 'OPEN' && Boolean(row.open_order) && !row.workshop_order_id
}

/** Selection and quick action "add to order" of the "Offene Aktionen" rows with an open order. */
export function useCampaignPlanning(rows: readonly OpenCampaignRow[], enabled: boolean) {
  const { t } = useTranslation('vehicles')
  const addTasks = useAddNoticeTasks()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const plannable = enabled ? rows.filter(isPlannableOnOpenOrder) : []
  const chosen = plannable.filter((row) => selected.has(row.id))

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const toggleAll = () => setSelected(chosen.length === plannable.length ? new Set() : new Set(plannable.map((row) => row.id)))

  const add = async (targets: readonly OpenCampaignRow[]) => {
    const orderTargets = targets.flatMap((row) => (row.open_order ? [{ noticeId: row.id, orderId: row.open_order.id }] : []))
    const { added, failed } = await addTasks.mutateAsync(orderTargets)
    setSelected((current) => new Set([...current].filter((id) => !added.includes(id))))
    if (added.length > 0) {
      toast.success(targets.length === 1 ? t('openCampaigns.added') : t('openCampaigns.addedCount', { count: added.length }))
    }
    if (failed.length > 0) {
      toast.error(
        targets.length === 1
          ? getErrorMessage(failed[0].error, t('openCampaigns.addFailed'))
          : t('openCampaigns.addFailedCount', { count: failed.length }),
      )
    }
  }

  return {
    isPending: addTasks.isPending,
    canPlan: enabled,
    isSelected: (id: string) => selected.has(id),
    plannableCount: plannable.length,
    chosen,
    toggle,
    toggleAll,
    addOne: (row: OpenCampaignRow) => add([row]),
    addChosen: () => add(chosen),
  }
}
