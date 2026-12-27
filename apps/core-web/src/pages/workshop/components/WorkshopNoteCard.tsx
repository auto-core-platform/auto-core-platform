import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import type { WorkshopOrder } from '@/api/types'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

/** Same limit as the API (`workshopNote`). */
const WORKSHOP_NOTE_MAX_LENGTH = 2000

interface WorkshopNoteCardProps {
  order: WorkshopOrder
  isLocked: boolean
  onSave: (value: string, knownValue?: string) => void
}

/** AUT-3207: what the office tells the mechanic; shown on the task and the job card. */
export function WorkshopNoteCard({ order, isLocked, onSave }: WorkshopNoteCardProps) {
  const { t } = useTranslation('workshop')
  const knownNote = useRef<string>(undefined)

  return (
    <Card data-testid='workshop-note-card'>
      <CardHeader className='pb-3'>
        <CardTitle className='text-base font-semibold'>{t('taskList.workshopNote')}</CardTitle>
        <p className='text-sm text-muted-foreground'>{t('taskList.workshopNoteVisibility')}</p>
      </CardHeader>
      <CardContent>
        <InlineEdit
          mode='textarea'
          rows={3}
          maxLength={WORKSHOP_NOTE_MAX_LENGTH}
          placeholder={t('taskList.workshopNotePlaceholder')}
          value={order.workshop_note || ''}
          readOnly={isLocked}
          onEditStart={(value) => (knownNote.current = value)}
          onSave={(value) => onSave(value, knownNote.current)}
          emptyText={t(isLocked ? 'taskList.workshopNoteNone' : 'taskList.workshopNoteEmpty')}
          ariaLabel={t('taskList.workshopNote')}
        />
      </CardContent>
    </Card>
  )
}
