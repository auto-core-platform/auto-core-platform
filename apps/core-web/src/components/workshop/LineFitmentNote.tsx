import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatDate } from '@/lib/format/display'
import { needsFitmentCheck } from './line-mark-rules'
import type { TaskLineItem } from './TaskLineItemEditor'
import type { LineMarks } from './use-line-marks'

/** AUT-4775: the note of the parts catalog stays readable; the check is stored once. */
export function LineFitmentNote({
  item,
  readOnly,
  marks,
  name,
}: {
  item: TaskLineItem
  readOnly: boolean
  marks: LineMarks
  name: string
}) {
  const { t } = useTranslation('workshop')
  if (item.type !== 'PART' || !item.fitmentNotes) return null
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-0.5 text-xs">
      <span className="text-muted-foreground [overflow-wrap:anywhere]">{t('taskLineEditor.fitmentNote', { note: item.fitmentNotes })}</span>
      {item.fitmentConfirmedAt ? (
        <span className="font-medium text-info">{t('taskLineEditor.fitmentCheckedOn', { date: formatDate(item.fitmentConfirmedAt) })}</span>
      ) : null}
      {!readOnly && needsFitmentCheck(item) ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 line-table:pointer-fine:min-h-8"
          disabled={marks.pending}
          data-action-id={ENTITY_ACTION_IDS.workOrderLineFitmentCheck}
          aria-label={t('taskLineEditor.confirmFitmentAria', { name })}
          onClick={marks.confirmFitment}
        >
          {t('taskLineEditor.confirmFitment')}
        </Button>
      ) : null}
    </div>
  )
}
