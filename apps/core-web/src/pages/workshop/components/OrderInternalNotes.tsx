import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkshopOrder } from '@/api/types'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'

/** Notes that only the office sees. One part of the notes card. */
export function OrderInternalNotes({
  order,
  isLocked,
  startEditing = false,
  onSave,
}: {
  order: WorkshopOrder
  isLocked: boolean
  /** The note was just added: its editor opens right away. */
  startEditing?: boolean
  onSave: (value: string, knownValue?: string) => void
}) {
  const { t } = useTranslation('workshop')
  const knownNotes = useRef(startEditing ? '' : undefined)
  return (
    <section className="space-y-1">
      <h3 className="text-xs font-medium text-muted-foreground" title={t('taskList.internalNotesVisibility')}>{t('taskList.internalNotes')}</h3>
      <InlineEdit
        mode="textarea"
        rows={5}
        placeholder={t('taskList.internalNotesPlaceholder')}
        value={order.notes || ''}
        readOnly={isLocked}
        startEditing={startEditing}
        saveOnLeave
        onEditStart={(value) => (knownNotes.current = value)}
        onSave={(value) => onSave(value, knownNotes.current)}
        emptyText={t('taskList.internalNotesEmpty')}
        ariaLabel={t('taskList.internalNotesAria')}
      />
    </section>
  )
}
