import { Pencil, Pin, PinOff, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { useDeleteCustomerNote, usePinCustomerNote, type CustomerNote } from '@/api/customers'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canManageCustomerNotes } from './action-role-predicates'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'
import { openRecordActionDialog, type RecordActionNavigation } from './customer-vehicle-page-actions'

type NoteMutationContext = {
  onTogglePin: (note: CustomerNote) => Promise<void>
  onDelete: (note: CustomerNote) => Promise<void>
}

export function customerNoteEditId(noteId: string) {
  return `${ids.customerEditNote}.${noteId.replaceAll('-', '')}`
}

export function createCustomerNoteActions(t: TFunction<'customers'>, customerId: string) {
  const pathname = APP_ROUTE_PATHS.customerDetail.replace(':id', customerId)
  const create: EntityActionDefinition<{ id: string }, RecordActionNavigation> = {
    id: ids.customerAddNote,
    kind: 'dialog',
    label: t('notes.addAction'),
    icon: Plus,
    isAllowedForRole: canManageCustomerNotes,
    isEnabled: () => true,
    run: (_record, context) => openRecordActionDialog(pathname, ids.customerAddNote, context),
  }
  const edit = (note: CustomerNote): EntityActionDefinition<CustomerNote, RecordActionNavigation> => ({
    id: ids.customerEditNote,
    kind: 'dialog',
    label: t('notes.editAction'),
    icon: Pencil,
    isAllowedForRole: canManageCustomerNotes,
    isEnabled: () => true,
    run: (_record, context) => openRecordActionDialog(pathname, customerNoteEditId(note.id), context),
  })
  const pin = (note: CustomerNote) => ({
    id: ids.customerPinNote,
    kind: 'run',
    label: note.pinned ? t('notes.unpinAction') : t('notes.pinAction'),
    icon: note.pinned ? PinOff : Pin,
    isAllowedForRole: canManageCustomerNotes,
    isEnabled: () => true,
    run: (record, { onTogglePin }) => onTogglePin(record),
  } satisfies EntityActionDefinition<CustomerNote, NoteMutationContext>)
  const remove = {
    id: ids.customerDeleteNote,
    kind: 'run',
    label: t('notes.deleteAction'),
    icon: Trash2,
    destructive: true,
    confirm: {
      title: t('notes.deleteConfirmTitle'),
      description: t('notes.deleteConfirmDescription'),
      confirmLabel: t('notes.deleteAction'),
      cancelLabel: t('notes.cancelAction'),
    },
    isAllowedForRole: canManageCustomerNotes,
    isEnabled: () => true,
    run: (record, { onDelete }) => onDelete(record),
  } satisfies EntityActionDefinition<CustomerNote, NoteMutationContext>

  return { create, edit, pin, remove }
}

export function useCustomerNoteActionMutations(customerId: string) {
  const { t } = useTranslation('customers')
  const pinNote = usePinCustomerNote(customerId)
  const deleteNote = useDeleteCustomerNote(customerId)

  const onTogglePin = async (note: CustomerNote) => {
    try {
      await pinNote.mutateAsync({ noteId: note.id, pinned: !note.pinned })
    } catch {
      toast.error(t('notes.pinFailed'))
    }
  }

  const onDelete = async (note: CustomerNote) => {
    try {
      await deleteNote.mutateAsync({ noteId: note.id })
      toast.success(t('notes.deleteSuccess'))
    } catch {
      toast.error(t('notes.deleteFailed'))
    }
  }

  return { onTogglePin, onDelete }
}
