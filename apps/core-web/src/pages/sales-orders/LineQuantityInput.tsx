import { useRef } from 'react'
import { LineDecimalInput } from '@/components/sales/LineDecimalInput'
import { quantityEnter } from './sales-order-counter-entry'

/**
 * Quantity of an order line, part of the counter entry (AUT-3383): Enter opens the next part search. A code scanned
 * into the field is handed to that search and the quantity it overwrote comes back.
 */
export function LineQuantityInput({
  onNextPart,
  ...props
}: Omit<React.ComponentProps<typeof LineDecimalInput>, 'kind' | 'onKeyDown' | 'onFocus'> & {
  onNextPart: (scanned?: string) => void
}) {
  const before = useRef<number | ''>('')

  return (
    <LineDecimalInput
      {...props}
      kind="qty"
      onFocus={() => {
        before.current = Number(props.value)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
        event.preventDefault()
        const text = event.currentTarget.value
        const meaning = quantityEnter(text)
        if (meaning === 'next') onNextPart()
        if (meaning !== 'scan') return
        props.onValueChange(before.current)
        onNextPart(text.trim())
      }}
    />
  )
}
