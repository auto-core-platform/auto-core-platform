import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Info, Loader2, Pin } from 'lucide-react'
import { toast } from 'sonner'
import {
  useCreateCustomerNote,
  useCustomerNotes,
  useUpdateCustomerNote,
  type CustomerNote,
} from '@/api/customers'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createCustomerNoteActions, customerNoteEditId, useCustomerNoteActionMutations } from '@/features/actions/customer-note-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { canManageCustomerNotes } from '@/features/actions/action-role-predicates'
import { useAuthSession } from '@/api/auth-session'
import { formatDateTime } from '@/lib/format'
import { formatTenantMemberRole } from '@/lib/i18n'

const TEXTAREA_CLASS =
  'flex min-h-[60px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50'

function NotePrivacyHint() {
  const { t } = useTranslation('customers')
  const [open, setOpen] = useState(false)
  const isTapRef = useRef(false)

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <Button
          type='button'
          variant='ghost'
          size='icon'
          data-testid='customer-note-privacy-info'
          className='h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground max-sm:min-h-11 max-sm:min-w-11'
          aria-label={t('notes.privacyInfoAria')}
          onPointerDown={(event) => {
            // Radix ignores touch pointers for tooltips, so a tap has to open the hint itself.
            isTapRef.current = event.pointerType === 'touch'
            if (isTapRef.current) {
              event.preventDefault()
              setOpen(true)
            }
          }}
          onClick={(event) => {
            if (isTapRef.current) {
              isTapRef.current = false
              event.preventDefault()
            }
          }}
        >
          <Info className='h-4 w-4' aria-hidden='true' />
        </Button>
      </TooltipTrigger>
      <TooltipContent side='bottom' className='text-left'>
        {t('notes.legalHint')}
      </TooltipContent>
    </Tooltip>
  )
}

function NoteCreateForm({
  customerId,
}: {
  customerId: string
}) {
  const { t } = useTranslation('customers')
  const createNote = useCreateCustomerNote(customerId)
  const [draftBody, setDraftBody] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  useActionParamOpen(ENTITY_ACTION_IDS.customerAddNote, () => inputRef.current?.focus())

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault()
    const trimmed = draftBody.trim()
    if (!trimmed) return
    try {
      await createNote.mutateAsync({ body: trimmed })
      setDraftBody('')
      toast.success(t('notes.createSuccess'))
    } catch {
      toast.error(t('notes.createFailed'))
    }
  }

  return (
    <form onSubmit={handleCreate} className='space-y-2'>
      <textarea
        ref={inputRef}
        value={draftBody}
        onChange={(event) => setDraftBody(event.target.value)}
        placeholder={t('notes.placeholder')}
        aria-label={t('notes.placeholder')}
        rows={2}
        maxLength={4000}
        className={TEXTAREA_CLASS}
      />
      <div className='flex justify-end'>
        <Button
          type='submit'
          data-action-id={ENTITY_ACTION_IDS.customerAddNote}
          size='sm'
          className='max-sm:min-h-11'
          disabled={createNote.isPending || !draftBody.trim()}
        >
          {createNote.isPending ? <Loader2 className='mr-2 h-4 w-4 animate-spin' /> : null}
          {t('notes.addAction')}
        </Button>
      </div>
    </form>
  )
}

function CustomerNoteEditForm({
  initialBody,
  isSaving,
  onCancel,
  onSave,
}: {
  initialBody: string
  isSaving: boolean
  onCancel: () => void
  onSave: (body: string) => Promise<void>
}) {
  const { t } = useTranslation('customers')
  const [editBody, setEditBody] = useState(initialBody)

  return (
    <div className='space-y-2'>
      <textarea
        value={editBody}
        onChange={(event) => setEditBody(event.target.value)}
        placeholder={t('notes.editPlaceholder')}
        aria-label={t('notes.editPlaceholder')}
        rows={2}
        maxLength={4000}
        className={TEXTAREA_CLASS}
      />
      <div className='flex justify-end gap-2'>
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='max-sm:min-h-11'
          onClick={onCancel}
        >
          {t('notes.cancelAction')}
        </Button>
        <Button
          type='button'
          size='sm'
          className='max-sm:min-h-11'
          disabled={isSaving || !editBody.trim()}
          onClick={() => void onSave(editBody.trim())}
        >
          {isSaving ? <Loader2 className='mr-2 h-4 w-4 animate-spin' /> : null}
          {t('notes.saveAction')}
        </Button>
      </div>
    </div>
  )
}

function CustomerNoteRow({
  note,
  customerId,
  role,
  onSaveEdit,
  isSavingEdit,
  mutations,
}: {
  note: CustomerNote
  customerId: string
  role: string | undefined
  onSaveEdit: (noteId: string, body: string) => Promise<boolean>
  isSavingEdit: boolean
  mutations: ReturnType<typeof useCustomerNoteActionMutations>
}) {
  const { t } = useTranslation('customers')
  const [isEditing, setIsEditing] = useState(false)
  const navigation = useRecordActionNavigation()
  const actions = createCustomerNoteActions(t, customerId)
  const edit = actions.edit(note)
  const pin = actions.pin(note)
  const buttonClass = 'h-8 w-8 max-sm:min-h-11 max-sm:min-w-11 [&_svg]:mr-0'

  useActionParamOpen(customerNoteEditId(note.id), () => {
    if (edit.isAllowedForRole(role)) setIsEditing(true)
  })

  async function handleSave(trimmed: string) {
    if (!trimmed) return
    const ok = await onSaveEdit(note.id, trimmed)
    if (ok) {
      setIsEditing(false)
    }
  }

  return (
    <li
      data-testid={`customer-note-item-${note.id}`}
      data-pinned={note.pinned ? 'true' : 'false'}
      className='rounded-md border border-border bg-card p-3 space-y-2'
    >
      {isEditing ? (
        <CustomerNoteEditForm
          initialBody={note.body}
          isSaving={isSavingEdit}
          onCancel={() => setIsEditing(false)}
          onSave={handleSave}
        />
      ) : (
        <>
          <div className='flex items-start justify-between gap-2'>
            <p className='text-sm whitespace-pre-wrap break-words flex-1'>{note.body}</p>
            {note.pinned ? (
              <Badge variant='secondary' className='shrink-0 gap-1'>
                <Pin className='h-3 w-3' />
                {t('notes.pinnedBadge')}
              </Badge>
            ) : null}
          </div>
          <div className='flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground'>
            <span>
              {formatDateTime(note.created_at)}
              {note.author_role ? ` · ${formatTenantMemberRole(note.author_role)}` : ''}
            </span>
            <div className='flex items-center gap-1'>
              <RegistryActionButton variant='ghost' size='icon' className={buttonClass} aria-label={pin.label} label='' action={pin} record={note} runContext={mutations} role={role} />
              <RegistryActionButton variant='ghost' size='icon' className={buttonClass} aria-label={edit.label} label='' action={edit} record={note} runContext={navigation} role={role} />
              <RegistryActionButton variant='ghost' size='icon' className={buttonClass + ' text-destructive hover:text-destructive'} aria-label={actions.remove.label} label='' action={actions.remove} record={note} runContext={mutations} role={role} />
            </div>
          </div>
        </>
      )}
    </li>
  )
}

export function CustomerNotesCard({ customerId }: { customerId: string }) {
  const { t } = useTranslation('customers')
  const { data: session } = useAuthSession()
  const role = session?.activeRole
  const canManage = canManageCustomerNotes(role)
  const { data, isLoading, error, refetch } = useCustomerNotes(customerId)
  const updateNote = useUpdateCustomerNote(customerId)
  const mutations = useCustomerNoteActionMutations(customerId)

  const notes = [...(data?.data ?? [])].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  })

  async function handleSaveEdit(noteId: string, body: string): Promise<boolean> {
    try {
      await updateNote.mutateAsync({ noteId, body })
      toast.success(t('notes.updateSuccess'))
      return true
    } catch {
      toast.error(t('notes.updateFailed'))
      return false
    }
  }

  return (
    <Card data-testid='customer-notes-card'>
      <CardHeader className='flex-row items-center justify-between space-y-0'>
        <CardTitle className='text-base font-semibold'>{t('notes.title')}</CardTitle>
        <NotePrivacyHint />
      </CardHeader>
      <CardContent className='space-y-4'>
        {canManage ? <NoteCreateForm customerId={customerId} /> : null}

        {isLoading ? (
          <div role='status' className='space-y-2' aria-label={t('notes.loading')}>
            <Skeleton className='h-14 w-full' />
            <Skeleton className='h-14 w-full' />
          </div>
        ) : error ? (
          <div className='space-y-2 text-sm text-muted-foreground'>
            <p>{t('notes.loadFailed')}</p>
            <Button
              variant='outline'
              size='sm'
              onClick={() => refetch()}
            >
              {t('activity.retry')}
            </Button>
          </div>
        ) : notes.length === 0 ? (
          <p className='text-sm text-muted-foreground'>{t('notes.empty')}</p>
        ) : (
          <ul className='space-y-3' data-testid='customer-notes-list'>
            {notes.map((note) => (
              <CustomerNoteRow
                key={note.id}
                note={note}
                role={role}
                customerId={customerId}
                onSaveEdit={handleSaveEdit}
                isSavingEdit={updateNote.isPending}
                mutations={mutations}
              />
            ))}
          </ul>
        )}
      </CardContent>

    </Card>
  )
}
