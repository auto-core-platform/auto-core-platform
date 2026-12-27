import { useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { isLineQuantityId, isTouchInput, lineQuantityId } from './sales-order-counter-entry'

/**
 * Puts the focus on a line's quantity with the value selected. On touch only if a quantity already has the focus:
 * the keyboard is open then, and the next entry must not land in another line.
 */
function focusLineQuantity(line: number) {
  if (isTouchInput() && !isLineQuantityId(document.activeElement?.id)) return
  const field = document.getElementById(lineQuantityId(line)) as HTMLInputElement | null
  // A field that already has the focus gets no new focus event: leave it first, so it notes its present value.
  field?.blur()
  field?.focus()
  field?.select()
}

export type PartSearchHandle = {
  /** After the customer is chosen: the search on a desktop, only its button on touch. */
  start: () => void
  /** Opens the search; a scanned code is taken as soon as its result is there. */
  open: (scanned?: string) => void
}

/** Ways into and out of the part search for entry without a mouse (AUT-3383). */
export function usePartSearchOpening({
  handleRef,
  isOpen,
  openWith,
}: {
  handleRef?: Ref<PartSearchHandle>
  isOpen: boolean
  /** Opens the popover; `text` replaces the search field, `scanned` also takes its hit. */
  openWith: (text?: string, scanned?: boolean) => void
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  /** Line whose quantity takes the focus when the popover closes after a pick. */
  const pickedLine = useRef<number | null>(null)
  /** Set for a pick made before the popover ever mounted (a cached search): nothing closes that could move the focus. */
  const [unmountedPick, setUnmountedPick] = useState<{ line: number } | null>(null)
  useEffect(() => {
    if (unmountedPick) focusLineQuantity(unmountedPick.line)
  }, [unmountedPick])
  const picked = (line: number) => {
    if (contentRef.current) pickedLine.current = line
    else setUnmountedPick({ line })
  }
  const input = () => contentRef.current?.querySelector('input')

  const open = (scanned?: string) => {
    // The popover hangs on its button: from a line far down it would open off screen.
    triggerRef.current?.scrollIntoView?.({ block: 'nearest' })
    openWith(scanned, scanned !== undefined)
  }
  useImperativeHandle(handleRef, () => ({
    open,
    start: () => (isTouchInput() ? triggerRef.current?.focus() : open()),
  }))

  return {
    picked,
    triggerProps: {
      ref: triggerRef,
      // The button only opens: a habitual click right after the search opened itself must not close it.
      onClick: (event: { preventDefault: () => void }) => {
        if (!isOpen) return
        event.preventDefault()
        input()?.focus()
      },
      // Typing or scanning on the focused button starts the search with that character.
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey || event.key === ' ') return
        event.preventDefault()
        openWith(event.key)
      },
    },
    contentProps: {
      ref: contentRef,
      // Radix would select a typed first character and the next one would replace it.
      onOpenAutoFocus: (event: Event) => {
        const field = input()
        if (!field) return
        event.preventDefault()
        field.focus()
        field.setSelectionRange(field.value.length, field.value.length)
      },
      onCloseAutoFocus: (event: Event) => {
        const line = pickedLine.current
        pickedLine.current = null
        if (line === null || isTouchInput()) return
        event.preventDefault()
        focusLineQuantity(line)
      },
    },
  }
}
