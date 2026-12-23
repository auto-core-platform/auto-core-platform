import { useId, useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import {
  formatNumberValue,
  INVALID_NUMBER,
  toNumberValue,
  type NumberFieldKind,
} from '@/lib/number-field'

type NumberFieldProps = Omit<ComponentProps<typeof Input>, 'type' | 'inputMode' | 'value' | 'onChange'> & {
  kind: NumberFieldKind
  /** Plain number string ("12500.5"), "" or INVALID_NUMBER. */
  value: string
  onValueChange: (value: string) => void
}

/**
 * Text field for amounts, kilometres and years: understands German writing, formats on leaving and reports
 * unclear input. A text input, so neither the mouse wheel nor the arrow keys change the value.
 */
export function NumberField({ kind, value, onValueChange, onBlur, ...props }: NumberFieldProps) {
  const { t, i18n } = useTranslation('vehicleStock')
  const language = i18n.language
  const errorId = useId()
  const [touched, setTouched] = useState(false)
  const [shown, setShown] = useState(() => ({ value, language, text: formatNumberValue(value, kind, language) }))

  // The form changed the value (loaded, prefilled, cleared) or the language did: show it formatted.
  if (shown.value !== value || shown.language !== language) {
    const text = value === INVALID_NUMBER ? shown.text : formatNumberValue(value, kind, language)
    setShown({ value, language, text })
  }

  const invalid = value === INVALID_NUMBER
  const showError = invalid && touched
  return (
    <>
      <Input
        {...props}
        type="text"
        inputMode={kind === 'amount' ? 'decimal' : 'numeric'}
        value={shown.text}
        aria-invalid={showError || props['aria-invalid']}
        aria-describedby={showError ? errorId : props['aria-describedby']}
        onChange={(event) => {
          const text = event.target.value
          const next = toNumberValue(text, kind, language)
          setShown({ value: next, language, text })
          onValueChange(next)
        }}
        onBlur={(event) => {
          setTouched(true)
          if (!invalid) setShown({ value, language, text: formatNumberValue(value, kind, language) })
          onBlur?.(event)
        }}
      />
      {showError ? (
        <span id={errorId} role="alert" className="block text-sm text-destructive">
          {t(`numberField.${kind}`)}
        </span>
      ) : null}
    </>
  )
}
