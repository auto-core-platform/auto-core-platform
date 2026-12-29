import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import type { WorkshopOrder } from '@/api/types'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'

/** Same limit as the API (`workshopNote`). */
const WORKSHOP_NOTE_MAX_LENGTH = 2000

interface WorkshopNoteProps {
  order: WorkshopOrder
  isLocked: boolean
  /** The note was just added: its editor opens right away. */
  startEditing?: boolean
  onSave: (value: string, knownValue?: string) => void
}

/** AUT-3207: what the office tells the mechanic; shown on the task and the job card. One part of the notes card. */
export function WorkshopNote({ order, isLocked, startEditing = false, onSave }: WorkshopNoteProps) {
  const { t } = useTranslation('workshop')
  const knownNote = useRef(startEditing ? '' : undefined)

  return (
    <section className='space-y-1' data-testid='workshop-note-card'>
      <h3 className='text-xs font-medium text-muted-foreground' title={t('taskList.workshopNoteVisibility')}>{t('taskList.workshopNote')}</h3>
      <InlineEdit
        mode='textarea'
        rows={3}
        maxLength={WORKSHOP_NOTE_MAX_LENGTH}
        placeholder={t('taskList.workshopNotePlaceholder')}
        value={order.workshop_note || ''}
        readOnly={isLocked}
        startEditing={startEditing}
        saveOnLeave
        onEditStart={(value) => (knownNote.current = value)}
        onSave={(value) => onSave(value, knownNote.current)}
        emptyText={t('taskList.workshopNoteEmpty')}
        ariaLabel={t('taskList.workshopNote')}
      />
    </section>
  )
}
