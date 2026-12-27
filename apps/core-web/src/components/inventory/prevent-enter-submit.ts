import type { KeyboardEvent } from 'react'

/** A scanner ends its input with Enter, which must not save the dialog. */
export function preventEnterSubmit(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === 'Enter') event.preventDefault()
}
