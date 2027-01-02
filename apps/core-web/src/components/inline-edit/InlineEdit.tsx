import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Pencil } from 'lucide-react'
import { mobileFieldTextClass } from '@/lib/mobile-field-text'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { TruncatedValueTooltip } from '@/components/ui/tooltip'
import type { ZodType } from 'zod'
import { Textarea } from '@/components/ui/textarea'
import { useSaveOnLeave } from './use-save-on-leave'

type InlineEditMode = 'text' | 'textarea'

type InlineEditProps = {
  value?: string | null
  /** `startValue` is the value the edit began with, also when `value` changed while the editor was open. */
  onSave: (nextValue: string, startValue: string) => Promise<void> | void
  /** Called when the editor opens, with the value the edit starts from. */
  onEditStart?: (value: string) => void
  /** Called when the editor closes without saving: cancelled, or left as it was. */
  onDiscard?: () => void
  /** While true an open draft counts as changed against `value`, not against the value it started from (after a reload). */
  compareWithStored?: boolean
  /** Optional Zod schema to validate the draft value before committing. */
  schema?: ZodType<string>
  /** Character cap for the editor, matching the limit the API enforces on the field. */
  maxLength?: number
  mode?: InlineEditMode
  placeholder?: string
  emptyText?: string
  rows?: number
  readOnly?: boolean
  /** Opens the editor right away, e.g. after "add a note". */
  startEditing?: boolean
  /** An open draft is also saved when the page is left without a blur (browser back), for `onSave` that does not throw. */
  saveOnLeave?: boolean
  className?: string
  displayClassName?: string
  inputClassName?: string
  ariaLabel?: string
  /** Full value for a truncated display, so a cut-off e-mail or VIN stays readable. */
  title?: string
  /** When true, uses a tel keyboard and autocomplete for phone numbers. */
  phone?: boolean
  /** Display-only formatter for a non-empty value; the editor keeps the raw value. */
  formatDisplay?: (value: string) => string
  /** Text at the field for a refused save (such as a taken VIN); null keeps the error to the caller's toast. */
  describeSaveError?: (error: unknown) => React.ReactNode
  /** Line under the editor for the current draft, such as a character counter. */
  describeDraft?: (draft: string) => React.ReactNode
}

function getFocusableElements() {
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',')

  return Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
    (element) =>
      !element.hasAttribute('disabled') &&
      element.getAttribute('aria-hidden') !== 'true' &&
      element.tabIndex !== -1,
  )
}

function findNextFocusable(current: HTMLElement, reverse: boolean) {
  const focusableElements = getFocusableElements()
  const index = focusableElements.indexOf(current)
  if (index < 0) return null
  const nextIndex = reverse ? index - 1 : index + 1
  return focusableElements[nextIndex] ?? null
}

interface KeyDownContext {
  event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>
  mode: InlineEditMode
  onCancel: () => void
  onCommit: () => Promise<boolean | void>
}

function handleInlineEditKeyDown({
  event,
  mode,
  onCancel,
  onCommit,
}: KeyDownContext) {
  if (event.key === 'Escape') {
    event.preventDefault()
    onCancel()
    return
  }

  if (mode === 'text') {
    if (event.key === 'Enter') {
      event.preventDefault()
      void onCommit().catch(() => undefined)
      return
    }

    if (event.key === 'Tab') {
      const nextFocusable = findNextFocusable(
        event.currentTarget as HTMLElement,
        event.shiftKey,
      )
      event.preventDefault()
      void onCommit()
        .then((committed) => {
          if (committed && nextFocusable) {
            nextFocusable.focus()
          }
        })
        .catch(() => undefined)
    }
    return
  }

  if (
    mode === 'textarea' &&
    event.key === 'Enter' &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey
  ) {
    event.preventDefault()
    void onCommit().catch(() => undefined)
  }
}

type InputRef = React.RefObject<HTMLInputElement | null>
type TextareaRef = React.RefObject<HTMLTextAreaElement | null>

function activeEditorNode(mode: InlineEditMode, inputRef: InputRef, textareaRef: TextareaRef) {
  return mode === 'textarea' ? textareaRef.current : inputRef.current
}

/** Moves focus to the editor node on the next frame. */
function focusActiveEditor(mode: InlineEditMode, inputRef: InputRef, textareaRef: TextareaRef) {
  requestAnimationFrame(() => {
    activeEditorNode(mode, inputRef, textareaRef)?.focus()
  })
}

type InlineEditSessionOptions = {
  startEditing?: boolean
  mode: InlineEditMode
  readOnly: boolean
  value?: string | null
  emptyText?: string
  onSave: (nextValue: string, startValue: string) => Promise<void> | void
  onEditStart?: (value: string) => void
  onDiscard?: () => void
  compareWithStored?: boolean
  schema?: ZodType<string>
  describeSaveError?: (error: unknown) => React.ReactNode
  saveOnLeave?: boolean
}

/** Owns the draft value, focus, saving flag and validation error of an edit session. */
function useInlineEditSession({
  startEditing = false,
  mode,
  readOnly,
  value,
  emptyText,
  onSave,
  onEditStart,
  onDiscard,
  compareWithStored = false,
  schema,
  describeSaveError,
  saveOnLeave = false,
}: InlineEditSessionOptions) {
  const { t } = useTranslation('common')
  const normalizedValue = value ?? ''
  const [isEditing, setIsEditing] = React.useState(startEditing && !readOnly)
  const [draftValue, setDraftValue] = React.useState(normalizedValue)
  const [isSaving, setIsSaving] = React.useState(false)
  const [validationError, setValidationError] = React.useState<React.ReactNode>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const textareaRef = React.useRef<HTMLTextAreaElement>(null)
  const skipBlurCommitRef = React.useRef(false)
  const savingRef = React.useRef(false)
  const failedDraftRef = React.useRef<string | null>(null)
  const startValueRef = React.useRef(normalizedValue)
  const refocusAfterSaveRef = React.useRef(false)

  // A refused save re-enables the input only after the failed render; focus it then (AUT-2372).
  React.useEffect(() => {
    if (isSaving || !refocusAfterSaveRef.current) return
    refocusAfterSaveRef.current = false
    activeEditorNode(mode, inputRef, textareaRef)?.focus()
  }, [isSaving, mode])

  React.useEffect(() => {
    if (!isEditing) {
      setDraftValue(normalizedValue)
    }
  }, [isEditing, normalizedValue])

  React.useEffect(() => {
    if (!isEditing) return
    requestAnimationFrame(() => {
      const node = activeEditorNode(mode, inputRef, textareaRef)
      // Already focused by the user: moving the caret now would drop a selection the next key should replace.
      if (!node || node === document.activeElement) return
      node.focus()
      const length = node.value.length
      node.setSelectionRange(length, length)
    })
  }, [isEditing, mode])

  React.useEffect(() => {
    if (compareWithStored) startValueRef.current = normalizedValue
  }, [compareWithStored, normalizedValue])

  const closeEditor = React.useCallback(() => {
    skipBlurCommitRef.current = true
    setIsEditing(false)
  }, [])

  const cancelEdit = React.useCallback(() => {
    failedDraftRef.current = null
    setDraftValue(normalizedValue)
    setValidationError(null)
    closeEditor()
    onDiscard?.()
  }, [closeEditor, normalizedValue, onDiscard])

  const rejectDraft = React.useCallback(
    (message: string) => {
      setValidationError(message)
      focusActiveEditor(mode, inputRef, textareaRef)
    },
    [inputRef, mode, textareaRef],
  )

  // The refused value stays in the field; a later blur must not send it again.
  const keepRefusedDraft = React.useCallback(
    (error: unknown) => {
      failedDraftRef.current = draftValue
      setValidationError(describeSaveError?.(error) ?? null)
      refocusAfterSaveRef.current = true
      focusActiveEditor(mode, inputRef, textareaRef)
    },
    [describeSaveError, draftValue, mode],
  )

  const commitEdit = React.useCallback(async () => {
    // Disabling the input while saving blurs it; that blur must not send the same value a second time.
    if (savingRef.current) return false
    // Unchanged against either: an untouched draft must not undo what arrived meanwhile.
    if (draftValue === normalizedValue || draftValue === startValueRef.current) {
      setValidationError(null)
      closeEditor()
      onDiscard?.()
      return true
    }

    const result = schema?.safeParse(draftValue)
    if (result && !result.success) {
      rejectDraft(result.error.issues[0]?.message ?? t('inlineEdit.invalidValue'))
      return false
    }

    setValidationError(null)

    try {
      savingRef.current = true
      setIsSaving(true)
      await onSave(draftValue, startValueRef.current)
      closeEditor()
      return true
    } catch (error) {
      keepRefusedDraft(error)
      throw error
    } finally {
      savingRef.current = false
      setIsSaving(false)
    }
  }, [closeEditor, draftValue, keepRefusedDraft, normalizedValue, onDiscard, onSave, rejectDraft, schema, t])

  useSaveOnLeave(saveOnLeave && isEditing && !isSaving && draftValue !== normalizedValue, () => {
    if (draftValue !== startValueRef.current) void onSave(draftValue, startValueRef.current)
  })

  const handleBlur = () => {
    if (skipBlurCommitRef.current) {
      skipBlurCommitRef.current = false
      return
    }
    if (failedDraftRef.current === draftValue) return
    void commitEdit().catch(() => undefined)
  }

  const changeDraft = (next: string) => {
    failedDraftRef.current = null
    setDraftValue(next)
  }

  const beginEdit = () => {
    if (readOnly) return
    failedDraftRef.current = null
    startValueRef.current = normalizedValue
    setDraftValue(normalizedValue)
    skipBlurCommitRef.current = false
    setIsEditing(true)
    onEditStart?.(normalizedValue)
  }

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    handleInlineEditKeyDown({
      event,
      mode,
      onCancel: cancelEdit,
      onCommit: commitEdit,
    })
  }

  return {
    beginEdit,
    draftValue,
    handleBlur,
    handleKeyDown,
    inputRef,
    isEditing,
    isSaving,
    normalizedValue,
    resolvedEmptyText: emptyText ?? t('inlineEdit.emptyText'),
    setDraftValue: changeDraft,
    textareaRef,
    validationError,
  }
}

interface InlineEditorBaseProps {
  draftValue: string
  onChange: (val: string) => void
  onBlur: () => void
  validationError: React.ReactNode
  isSaving: boolean
  placeholder?: string
  ariaLabel?: string
  inputClassName?: string
  maxLength?: number
  describeDraft?: (draft: string) => React.ReactNode
}

function InlineEditError({ errorId, message }: { errorId: string; message: React.ReactNode }) {
  const ref = React.useRef<HTMLParagraphElement>(null)
  // A phone keeps the fixed bottom navigation over the page end: bring the new error above it.
  React.useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [message])
  return <p ref={ref} id={errorId} className='mt-1 scroll-mb-24 text-xs text-destructive' role='alert'>{message}</p>
}

type InlineTextInputProps = InlineEditorBaseProps & {
  inputRef: React.RefObject<HTMLInputElement | null>
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void
  phone?: boolean
}

function InlineTextInput({
  inputRef,
  onKeyDown,
  phone,
  draftValue,
  onChange,
  onBlur,
  validationError,
  isSaving,
  placeholder,
  ariaLabel,
  inputClassName,
  maxLength,
  describeDraft,
}: InlineTextInputProps) {
  const errorId = React.useId()

  return (
    <div>
      <Input
        ref={inputRef}
        type={phone ? 'tel' : undefined}
        autoComplete={phone ? 'tel' : undefined}
        value={draftValue}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        className={cn(
          'h-9 max-sm:h-11',
          validationError && 'border-destructive focus-visible:ring-destructive',
          inputClassName,
        )}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={!!validationError}
        aria-describedby={validationError ? errorId : undefined}
        disabled={isSaving}
      />
      {describeDraft && <p className='mt-1 text-xs text-muted-foreground'>{describeDraft(draftValue)}</p>}
      {validationError && <InlineEditError errorId={errorId} message={validationError} />}
    </div>
  )
}

type InlineTextareaInputProps = InlineEditorBaseProps & {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void
  rows: number
}

function InlineTextareaInput({
  textareaRef,
  onKeyDown,
  rows,
  draftValue,
  onChange,
  onBlur,
  validationError,
  isSaving,
  placeholder,
  ariaLabel,
  inputClassName,
  maxLength,
}: InlineTextareaInputProps) {
  const errorId = React.useId()

  return (
    <div>
      <Textarea
        ref={textareaRef}
        rows={rows}
        value={draftValue}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        className={cn(
          'w-full rounded-md border border-input bg-background px-3 py-2 outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring',
          mobileFieldTextClass,
          validationError && 'border-destructive focus-visible:ring-destructive',
          inputClassName,
        )}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={!!validationError}
        aria-describedby={validationError ? errorId : undefined}
        disabled={isSaving}
      />
      {validationError && <InlineEditError errorId={errorId} message={validationError} />}
    </div>
  )
}

interface InlineEditDisplayProps {
  buttonRef?: React.Ref<HTMLButtonElement>
  normalizedValue: string
  emptyText: string
  mode: InlineEditMode
  readOnly: boolean
  isSaving: boolean
  className?: string
  displayClassName?: string
  title?: string
  formatDisplay?: (value: string) => string
  onBeginEdit: () => void
}

/** The value line of a display field. A truncated value is handed back in full by the tooltip, not only by `title`. */
function InlineEditDisplayValue({
  value,
  isPlaceholder,
  mode,
  isSaving,
  displayClassName,
  title,
}: {
  value: string
  isPlaceholder: boolean
  mode: InlineEditMode
  isSaving: boolean
  displayClassName?: string
  title?: string
}) {
  const text = (
    <span
      className={cn(
        'block pr-5 text-sm transition-opacity',
        mode === 'textarea' && 'whitespace-pre-wrap',
        isPlaceholder && 'text-muted-foreground italic',
        isSaving && 'opacity-50',
        displayClassName,
      )}
      title={title}
    >
      {value}
    </span>
  )

  return title ? <TruncatedValueTooltip value={title}>{text}</TruncatedValueTooltip> : text
}

function InlineEditDisplay({
  normalizedValue,
  emptyText,
  mode,
  readOnly,
  isSaving,
  className,
  displayClassName,
  title,
  formatDisplay,
  onBeginEdit,
  buttonRef,
}: InlineEditDisplayProps) {
  const hasValue = normalizedValue.trim().length > 0
  const shownValue = hasValue && formatDisplay ? formatDisplay(normalizedValue) : normalizedValue

  const displayContent = (
    <div
      className={cn(
        'group/inline-edit relative w-full min-h-11 rounded-md px-2 py-1 -mx-2 text-left transition-colors',
        !readOnly && 'hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <InlineEditDisplayValue
        value={hasValue ? shownValue : emptyText}
        isPlaceholder={!hasValue}
        mode={mode}
        isSaving={isSaving}
        displayClassName={displayClassName}
        title={hasValue ? title : undefined}
      />
      {!readOnly && (
        isSaving ? (
          <Loader2 className='pointer-events-none absolute right-1.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted-foreground' />
        ) : (
          <Pencil className='pointer-events-none absolute right-1.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground opacity-0 transition-opacity pointer-coarse:opacity-70 hover-capable:group-hover/inline-edit:opacity-70' />
        )
      )}
    </div>
  )

  if (readOnly) {
    return displayContent
  }

  return (
    <button ref={buttonRef} type='button' onClick={onBeginEdit} className='w-full text-left'>
      {displayContent}
    </button>
  )
}

function InlineEditActiveEditor({
  mode,
  editorProps,
  textareaRef,
  inputRef,
  rows,
  phone,
}: {
  mode: InlineEditMode
  editorProps: InlineEditorBaseProps & { onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void }
  textareaRef: TextareaRef
  inputRef: InputRef
  rows?: number
  phone?: boolean
}) {
  if (mode === 'textarea') {
    return <InlineTextareaInput {...editorProps} textareaRef={textareaRef} rows={rows ?? 4} />
  }
  return <InlineTextInput {...editorProps} inputRef={inputRef} phone={phone} />
}

type EditorSession = ReturnType<typeof useInlineEditSession>
type EditorExtras = Pick<InlineEditorBaseProps, 'placeholder' | 'ariaLabel' | 'inputClassName' | 'maxLength' | 'describeDraft'>

function buildEditorProps(session: EditorSession, extras: EditorExtras) {
  return {
    draftValue: session.draftValue,
    onChange: session.setDraftValue,
    onBlur: session.handleBlur,
    onKeyDown: session.handleKeyDown,
    validationError: session.validationError,
    isSaving: session.isSaving,
    ...extras,
  }
}

export function InlineEdit({
  value,
  onSave,
  onEditStart,
  onDiscard,
  compareWithStored,
  schema,
  mode = 'text',
  emptyText,
  rows,
  readOnly = false,
  className,
  displayClassName,
  title,
  phone,
  formatDisplay,
  describeSaveError,
  startEditing,
  saveOnLeave,
  ...extras
}: InlineEditProps) {
  const session = useInlineEditSession({
    mode,
    readOnly,
    value,
    emptyText,
    onSave,
    onEditStart,
    onDiscard,
    compareWithStored,
    schema,
    describeSaveError,
    startEditing,
    saveOnLeave,
  })
  const editorProps = buildEditorProps(session, extras)
  const displayRef = React.useRef<HTMLButtonElement>(null)
  const wasEditingRef = React.useRef(false)
  // The editor unmounts on save/cancel and takes focus with it: hand it to the display (AUT-2614).
  React.useEffect(() => {
    if (wasEditingRef.current && !session.isEditing) {
      const active = document.activeElement
      if (!active || active === document.body) displayRef.current?.focus({ preventScroll: true })
    }
    wasEditingRef.current = session.isEditing
  }, [session.isEditing])

  if (!session.isEditing) {
    return (
      <InlineEditDisplay
        normalizedValue={session.normalizedValue}
        formatDisplay={formatDisplay}
        emptyText={session.resolvedEmptyText}
        mode={mode}
        readOnly={readOnly}
        isSaving={session.isSaving}
        className={className}
        displayClassName={displayClassName}
        title={title}
        onBeginEdit={session.beginEdit}
        buttonRef={displayRef}
      />
    )
  }

  return (
    <InlineEditActiveEditor
      mode={mode}
      editorProps={editorProps}
      textareaRef={session.textareaRef}
      inputRef={session.inputRef}
      rows={rows}
      phone={phone}
    />
  )
}
