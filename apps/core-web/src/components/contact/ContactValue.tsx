import * as React from 'react'
import { Pencil } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { TruncatedValueTooltip } from '@/components/ui/tooltip'
import { Input } from '@/components/ui/input'
import { contactHref, type ContactKind } from './contact-href'

type ContactValueProps = {
  kind: ContactKind
  value?: string | null
  onSave: (nextValue: string) => Promise<void> | void
  maxLength?: number
  placeholder?: string
  emptyText?: string
  /** Names the edit field and the edit button. */
  ariaLabel: string
  readOnly?: boolean
}

type ContactEditorProps = Pick<ContactValueProps, 'kind' | 'maxLength' | 'placeholder' | 'ariaLabel' | 'onSave'> & {
  initial: string
  onClose: () => void
}

function ContactEditor({ kind, initial, maxLength, placeholder, ariaLabel, onSave, onClose }: ContactEditorProps) {
  const [draft, setDraft] = React.useState(initial)
  const [saving, setSaving] = React.useState(false)
  const done = React.useRef(false)
  const inputRef = React.useRef<HTMLInputElement>(null)
  React.useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const commit = async () => {
    if (done.current) return
    done.current = true
    if (draft === initial) return onClose()
    setSaving(true)
    try {
      await onSave(draft)
      onClose()
    } catch {
      // The save handler reports the failure itself; the editor stays open for a retry.
      done.current = false
      setSaving(false)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }
  const cancel = () => {
    done.current = true
    onClose()
  }

  return (
    <Input
      ref={inputRef}
      type={kind === 'phone' ? 'tel' : 'email'}
      autoComplete={kind === 'phone' ? 'tel' : 'email'}
      value={draft}
      maxLength={maxLength}
      placeholder={placeholder}
      aria-label={ariaLabel}
      disabled={saving}
      className='h-9 max-sm:h-11'
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          void commit()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          cancel()
        }
      }}
    />
  )
}

/** Phone or e-mail as a `tel:` / `mailto:` link; editing only starts from the separate pencil button. */
export function ContactValue({
  kind,
  value,
  onSave,
  maxLength,
  placeholder,
  emptyText,
  ariaLabel,
  readOnly = false,
}: ContactValueProps) {
  const { t } = useTranslation('common')
  const [editing, setEditing] = React.useState(false)
  const text = (value ?? '').trim()

  if (!text) {
    return (
      <InlineEdit
        value={value}
        onSave={onSave}
        maxLength={maxLength}
        placeholder={placeholder}
        emptyText={emptyText}
        ariaLabel={ariaLabel}
        readOnly={readOnly}
        phone={kind === 'phone'}
      />
    )
  }

  if (editing) {
    return (
      <ContactEditor
        kind={kind}
        initial={value ?? ''}
        maxLength={maxLength}
        placeholder={placeholder}
        ariaLabel={ariaLabel}
        onSave={onSave}
        onClose={() => setEditing(false)}
      />
    )
  }

  return (
    <div className='flex min-w-0 items-center gap-1'>
      <a
        href={contactHref(kind, text)}
        aria-label={`${kind === 'phone' ? t('contactValue.callLabel') : t('contactValue.mailLabel')}: ${text}`}
        className='inline-flex min-h-6 min-w-0 items-center text-sm text-primary hover:underline max-sm:min-h-11 pointer-coarse:min-h-11'
      >
        {kind === 'email' ? (
          <TruncatedValueTooltip value={text}>
            <span className='truncate' title={text}>
              {text}
            </span>
          </TruncatedValueTooltip>
        ) : (
          <span className='truncate'>{text}</span>
        )}
      </a>
      {!readOnly && (
        <button
          type='button'
          onClick={() => setEditing(true)}
          aria-label={t('contactValue.editContact', { field: ariaLabel })}
          className='inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted max-sm:h-11 max-sm:w-11 pointer-coarse:h-11 pointer-coarse:w-11'
        >
          <Pencil className='h-3.5 w-3.5' />
        </button>
      )}
    </div>
  )
}
