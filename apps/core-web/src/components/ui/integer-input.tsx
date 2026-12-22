import * as React from 'react'

import { Input } from '@/components/ui/input'
import { parseIntegerInput } from '@/lib/euro-input'

type IntegerInputProps = Omit<React.ComponentProps<typeof Input>, 'type' | 'value' | 'onChange' | 'onBlur'> & {
  /** NaN while the typed text is not a whole number; the caller shows the error. */
  value: number
  onValueChange: (value: number) => void
}

const readInteger = (text: string): number => (text.trim() ? (parseIntegerInput(text) ?? Number.NaN) : 0)

const toText = (value: number): string => (Number.isNaN(value) ? '' : String(value))

/** Whole-number field that reads "1.200" as 1200 and shows the plain number on leaving the field. */
export function IntegerInput({ value, onValueChange, ...props }: IntegerInputProps) {
  const [text, setText] = React.useState(() => toText(value))

  // Only a value set from outside replaces the typed text.
  if (!Object.is(readInteger(text), value)) setText(toText(value))

  return (
    <Input
      {...props}
      type="text"
      inputMode="numeric"
      value={text}
      onChange={(event) => {
        setText(event.target.value)
        onValueChange(readInteger(event.target.value))
      }}
      onBlur={() => {
        if (text.trim() && !Number.isNaN(value)) setText(toText(value))
      }}
    />
  )
}
