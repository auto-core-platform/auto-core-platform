import * as React from 'react'
import { Loader2, Pencil } from 'lucide-react'

import { DateField, parseDisplayDate } from '@/components/ui/date-field'
import { completeDateText } from '@/components/ui/date-text'
import { formatIsoDateOnly } from '@/lib/format/display'

type InlineDateEditProps = {
  /** ISO `yyyy-MM-dd`, or an empty string for no date. */
  value: string
  /** A rejected promise keeps the field open with the typed text. */
  onSave: (iso: string) => Promise<void>
  describeSaveError: (error: unknown) => string
  ariaLabel: string
  emptyText: string
}

/** The typed date as ISO, '' for an emptied field, null while it is no date (DateField then shows why). */
function readDateText(text: string): string | null {
  return text === '' ? '' : parseDisplayDate(completeDateText(text))
}

/** Whether focus stays with the editor: inside it, or in the calendar popover, which renders outside of it. */
function keepsFocus(editor: HTMLElement, next: EventTarget | null): boolean {
  if (!(next instanceof HTMLElement)) return false
  return editor.contains(next) || next.closest('[data-radix-popper-content-wrapper]') !== null
}

function useInlineDateSession({ value, onSave, describeSaveError }: InlineDateEditProps) {
  const [isEditing, setIsEditing] = React.useState(false)
  const [draft, setDraft] = React.useState(value)
  const [isSaving, setIsSaving] = React.useState(false)
  const [saveError, setSaveError] = React.useState('')
  const savingRef = React.useRef(false)
  const refusedRef = React.useRef<string | null>(null)

  const open = () => {
    setDraft(value)
    setSaveError('')
    refusedRef.current = null
    setIsEditing(true)
  }

  const commit = async (text: string) => {
    const iso = readDateText(text)
    // A refused value is not sent again by a later blur.
    if (iso === null || savingRef.current || iso === refusedRef.current) return
    if (iso === value) {
      setIsEditing(false)
      return
    }
    savingRef.current = true
    setIsSaving(true)
    setDraft(iso)
    try {
      await onSave(iso)
      setIsEditing(false)
    } catch (error) {
      refusedRef.current = iso
      setSaveError(describeSaveError(error))
    } finally {
      savingRef.current = false
      setIsSaving(false)
    }
  }

  const change = (iso: string) => {
    refusedRef.current = null
    setSaveError('')
    setDraft(iso)
  }

  return { isEditing, draft, isSaving, saveError, open, commit, change, cancel: () => setIsEditing(false) }
}

type Session = ReturnType<typeof useInlineDateSession>

function InlineDateEditor({ session, ariaLabel }: { session: Session; ariaLabel: string }) {
  const ref = React.useRef<HTMLDivElement>(null)
  const errorId = React.useId()
  const input = () => ref.current?.querySelector('input')

  React.useEffect(() => {
    input()?.focus()
    input()?.select()
  }, [])

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target
    // Keys of the calendar popover stay with the calendar.
    if (!(target instanceof HTMLInputElement)) return
    if (event.key === 'Escape') {
      event.preventDefault()
      session.cancel()
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      // Leaving the field completes a short date and saves; a refused one gets the focus back.
      target.blur()
      target.focus()
    }
  }

  return (
    <div
      ref={ref}
      // Only listens to the field and the calendar button inside it.
      role='presentation'
      className='[&>div]:min-w-0'
      onKeyDown={handleKeyDown}
      // A tap on the calendar button must not end the edit (Safari does not focus buttons).
      onPointerDown={(event) => {
        if (event.target instanceof Element && event.target.closest('button')) event.preventDefault()
      }}
      onBlur={(event) => {
        if (!keepsFocus(event.currentTarget, event.relatedTarget)) void session.commit(input()?.value ?? '')
      }}
    >
      <DateField
        aria-label={ariaLabel}
        aria-invalid={session.saveError ? true : undefined}
        aria-describedby={session.saveError ? errorId : undefined}
        disabled={session.isSaving}
        value={session.draft}
        onChange={session.change}
      />
      {session.saveError ? (
        <p id={errorId} role='alert' className='mt-1 text-xs text-destructive'>{session.saveError}</p>
      ) : null}
    </div>
  )
}

/** Inline edit of a date with the same date field as the dialogs; shows and takes TT.MM.JJJJ. */
export function InlineDateEdit(props: InlineDateEditProps) {
  const session = useInlineDateSession(props)
  const buttonRef = React.useRef<HTMLButtonElement>(null)
  const wasEditingRef = React.useRef(false)
  // The editor unmounts on save/cancel and takes focus with it: hand it to the display.
  React.useEffect(() => {
    if (wasEditingRef.current && !session.isEditing && (!document.activeElement || document.activeElement === document.body)) {
      buttonRef.current?.focus({ preventScroll: true })
    }
    wasEditingRef.current = session.isEditing
  }, [session.isEditing])

  if (session.isEditing) return <InlineDateEditor session={session} ariaLabel={props.ariaLabel} />

  const Icon = session.isSaving ? Loader2 : Pencil
  return (
    <button
      ref={buttonRef}
      type='button'
      onClick={session.open}
      className='group/inline-edit relative -mx-2 min-h-11 w-full rounded-md px-2 py-1 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
    >
      <span className={props.value ? 'block pr-5' : 'block pr-5 italic text-muted-foreground'}>
        {props.value ? formatIsoDateOnly(props.value) : props.emptyText}
      </span>
      <Icon aria-hidden className='pointer-events-none absolute right-1.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground opacity-0 pointer-coarse:opacity-70 hover-capable:group-hover/inline-edit:opacity-70' />
    </button>
  )
}
