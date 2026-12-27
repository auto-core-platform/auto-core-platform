import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAddMechanicTaskChecklist, type MechanicTaskDetail } from '@/api/mechanic'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'

import { hasInspectionChecklist } from '../completion-gate'
import { MechanicTaskInspectionChecklist } from './MechanicTaskInspectionChecklist'

/** The checklist of a §57a task, or the offer to add it when the task has none (AUT-3204). */
export function MechanicPickerlChecklist({ task, readOnly }: { task: MechanicTaskDetail; readOnly: boolean }) {
  const { t } = useTranslation('workshop')
  const addChecklist = useAddMechanicTaskChecklist()

  if (hasInspectionChecklist(task)) {
    return <MechanicTaskInspectionChecklist taskId={task.taskId} readOnly={readOnly} />
  }
  if (!task.isPickerlTask || readOnly) return null

  const add = () =>
    addChecklist.mutate(task.taskId, {
      onError: (error) =>
        toast.error(getPermissionAwareErrorMessage(error, t('mechanic.taskDetail.checklist.addError'))),
    })

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
        <p className="text-sm font-medium">{t('mechanic.taskDetail.checklist.missing')}</p>
        <Button className="min-h-11" disabled={addChecklist.isPending} onClick={add}>
          {t('mechanic.taskDetail.checklist.add')}
        </Button>
      </CardContent>
    </Card>
  )
}
