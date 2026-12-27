import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { hasTooManyPriceDecimals, parseUnitPrice } from '@/lib/unit-price'

type UnitPriceInputProps = Omit<React.ComponentProps<typeof Input>, 'type' | 'value' | 'onChange' | 'onBlur'> & {
  id: string
  value: string
  onValueChange: (text: string) => void
}

/**
 * Field for a purchase unit price with up to 4 decimals (AUT-3264). Too many decimals mark it while typing;
 * other unreadable text is marked on leaving it. The typed text is never reformatted or rounded.
 */
export function UnitPriceInput({ id, value, onValueChange, ...props }: UnitPriceInputProps) {
  const { t } = useTranslation('common')
  const [left, setLeft] = React.useState(false)
  const unreadable = left && value.trim() !== '' && parseUnitPrice(value) === null
  const message = hasTooManyPriceDecimals(value)
    ? t('inputErrors.unitPriceDecimals')
    : unreadable
      ? t('inputErrors.amount')
      : null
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
          onValueChange(event.target.value)
        }}
        onBlur={() => setLeft(true)}
      />
      <FieldError id={errorId} message={message} />
    </>
  )
}
