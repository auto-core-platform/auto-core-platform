import * as React from 'react'

import { Input } from '@/components/ui/input'
import { parseIntegerInput } from '@/lib/euro-input'

type IntegerInputProps = Omit<React.ComponentProps<typeof Input>, 'type' | 'value' | 'onChange' | 'onBlur'> & {
  value: string
  /** `edited` is false for the reformatting on leaving the field, which must not clear an error. */
  onValueChange: (text: string, edited: boolean) => void
}

/** Whole-number field: "1.200" is 1200 (`readInteger`) and shows as the plain number on leaving the field. */
export function IntegerInput({ value, onValueChange, ...props }: IntegerInputProps) {
  return (
    <Input
      {...props}
      type="text"
      inputMode="numeric"
      value={value}
      onChange={(event) => onValueChange(event.target.value, true)}
      onBlur={() => {
        const number = parseIntegerInput(value)
        if (number !== null) onValueChange(String(number), false)
      }}
    />
  )
}
