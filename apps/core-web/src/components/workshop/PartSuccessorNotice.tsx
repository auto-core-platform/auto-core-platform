import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { usePartSuccessors, type PartSuccessor } from '@/api/workshop-part-successors'
import { Button } from '@/components/ui/button'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useReplaceWithSuccessor } from '@/features/workshop/use-replace-with-successor'
import { formatNumber } from '@/lib/format'

interface PartSuccessorNoticeProps {
  orderId: string
  lineId: string
  catalogItemId: string
  /** The line can still be swapped. */
  replaceable: boolean
  /** Names the line for the button's accessible name. */
  lineName: string
}

type ReplaceButtonProps = Pick<PartSuccessorNoticeProps, 'orderId' | 'lineId' | 'lineName'> & { successor: PartSuccessor }

function ReplaceButton({ orderId, lineId, lineName, successor }: ReplaceButtonProps) {
  const { t } = useTranslation('workshop')
  const { replace, isPending } = useReplaceWithSuccessor(orderId)
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="min-h-11 pointer-fine:md:min-h-8"
      disabled={isPending}
      data-action-id={ENTITY_ACTION_IDS.workshopPartLineReplaceSuccessor}
      aria-label={t('partSuccessor.replaceAria', { name: lineName })}
      onClick={() => void replace(lineId, successor)}
    >
      {t('partSuccessor.replace')}
    </Button>
  )
}

/** "Ersetzt durch …" of a superseded part on an order, with the step that puts the successor on the line. */
export function PartSuccessorNotice({ catalogItemId, replaceable, ...line }: PartSuccessorNoticeProps) {
  const { t } = useTranslation('workshop')
  const mayReplace = canManageWorkshopTasks(useAccess()) && replaceable
  const successor = usePartSuccessors(line.orderId).get(catalogItemId)
  if (!successor) return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" data-testid={`part-successor-${line.lineId}`}>
      <span className="font-medium text-warning">
        {t('partSuccessor.supersededBy', { sku: successor.supplierPartNumber, qty: formatNumber(successor.quantityOnHand) })}
        {successor.binLocation ? ` · ${t('partSuccessor.bin', { bin: successor.binLocation })}` : ''}
      </span>
      {mayReplace ? <ReplaceButton {...line} successor={successor} /> : null}
    </div>
  )
}
