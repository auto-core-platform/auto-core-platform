import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { amountToText, readAmount } from '@/lib/amount-input'

type MoneyInputProps = Omit<React.ComponentProps<typeof Input>, 'type' | 'value' | 'onChange' | 'onBlur'> & {
  id: string
  value: string
  /** `edited` is false for the reformatting on leaving the field, which must not clear an error. */
  onValueChange: (text: string, edited: boolean) => void
  /** Set after a save attempt, so Enter flags unreadable text without leaving the field. */
  showError?: boolean
}

/** Money field: "1200" and "1.200" are both 1.200,00, shown that way on leaving the field. */
export function MoneyInput({ id, value, onValueChange, showError = false, ...props }: MoneyInputProps) {
  const { t } = useTranslation('common')
  const [left, setLeft] = React.useState(false)
  const amount = readAmount(value)
  const message = amount === undefined && (left || showError) ? t('inputErrors.amount') : null
  const errorId = `${id}-error`

  return (
    <>
      <Input
        {...props}
        {...fieldInvalidProps(errorId, message)}
        id={id}
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(event) => {
          setLeft(false)
          onValueChange(event.target.value, true)
        }}
        onBlur={() => {
          setLeft(true)
          if (amount !== undefined) onValueChange(amountToText(amount), false)
        }}
      />
      <FieldError id={errorId} message={message} />
    </>
  )
}
