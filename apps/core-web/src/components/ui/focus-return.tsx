import * as React from 'react'

type FocusReturnRef = React.MutableRefObject<HTMLElement | null>

const FocusReturnContext = React.createContext<FocusReturnRef | null>(null)

type RootOpenProps = {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
}

/**
 * Remembers the focused element while an overlay opens, so closing it can hand focus back
 * even when it was opened by state and has no Radix trigger (AUT-2614).
 * With a real trigger, focus now returns to whatever had focus at open time (usually the trigger).
 * Capture runs in a layout effect of the root, i.e. after a child's commit-phase `autoFocus`; an
 * `autoFocus` field inside the content would be remembered instead of the opener, so avoid it.
 */
export function FocusReturnRoot<P extends RootOpenProps>({
  props,
  render,
}: {
  props: P
  render: (rootProps: P) => React.ReactElement
}) {
  const { open, defaultOpen, onOpenChange } = props
  const ref = React.useRef<HTMLElement | null>(null)
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen ?? false)
  const isOpen = open ?? uncontrolledOpen
  const wasOpen = React.useRef(false)

  // Layout effects here run before Radix FocusScope moves focus into the content.
  React.useLayoutEffect(() => {
    if (isOpen && !wasOpen.current) {
      const active = document.activeElement
      ref.current = active instanceof HTMLElement && active !== document.body ? active : null
    }
    wasOpen.current = isOpen
  }, [isOpen])

  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      setUncontrolledOpen(next)
      onOpenChange?.(next)
    },
    [onOpenChange],
  )

  return (
    <FocusReturnContext.Provider value={ref}>
      {render({ ...props, onOpenChange: handleOpenChange })}
    </FocusReturnContext.Provider>
  )
}

type CloseAutoFocusHandler = (event: Event) => void

/** True while another modal is open on top: focus must stay in there, also when this overlay closes after it opened. */
export function isBehindModal(element: Element | null | undefined): boolean {
  return Boolean(element?.closest('[aria-hidden="true"], [inert]'))
}

/** onCloseAutoFocus that returns focus to the remembered element when it is still in the DOM. */
export function useFocusReturnHandler(userHandler?: CloseAutoFocusHandler): CloseAutoFocusHandler {
  const ref = React.useContext(FocusReturnContext)
  return React.useCallback(
    (event: Event) => {
      userHandler?.(event)
      if (event.defaultPrevented || !ref) return
      const target = ref.current
      ref.current = null
      if (!target?.isConnected) return
      event.preventDefault()
      if (!isBehindModal(target)) target.focus({ preventScroll: true })
    },
    [ref, userHandler],
  )
}
