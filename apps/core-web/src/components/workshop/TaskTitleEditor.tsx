import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateWorkshopTask } from '@/api/workshop'
import type { WorkshopTask } from '@/api/types'
import { Input } from '@/components/ui/input'
import { getErrorMessage } from '@/lib/error-utils'

/**
 * AUT-4061: the title field in the row of the task. Enter or leaving it saves, Escape cancels, an empty or
 * unchanged text keeps the stored title; a refused save leaves the field open with the text.
 */
export function TaskTitleEditor({ orderId, task, onClose }: { orderId: string; task: WorkshopTask; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const updateTask = useUpdateWorkshopTask()
  const [draft, setDraft] = useState(task.title)
  // Enter closes the field, which blurs it: only one of the two may save.
  const done = useRef(false)
  // The field replaces the pencil that had the focus.
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])

  const save = async () => {
    const title = draft.trim()
    if (done.current) return
    if (!title || title === task.title) return onClose()
    done.current = true
    try {
      await updateTask.mutateAsync({ orderId, taskId: task.id, title })
      onClose()
    } catch (error) {
      done.current = false
      toast.error(getErrorMessage(error, t('sort.failed')))
    }
  }

  return (
    <Input
      ref={field}
      value={draft}
      aria-label={t('taskList.titleAria', { title: task.title })}
      className='h-9 min-w-0 flex-1 max-md:h-11 pointer-coarse:h-11'
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => void save()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') {
          event.preventDefault()
          void save()
        }
        if (event.key === 'Escape') {
          done.current = true
          onClose()
        }
      }}
    />
  )
}
