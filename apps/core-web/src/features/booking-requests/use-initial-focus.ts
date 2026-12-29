import { useEffect, useRef } from 'react'

/**
 * AUT-3807: the dialog starts on the first open choice, else on the confirm button, never on a close control. Runs once,
 * when the loaded form appears.
 */
export function useInitialFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const openChoice = Array.from(root.querySelectorAll('fieldset'))
      .find((fieldset) => !fieldset.querySelector('input[type=radio]:checked'))
      ?.querySelector<HTMLElement>('input[type=radio]')
    const target = openChoice ?? root.querySelector<HTMLElement>('[data-accept-confirm]:not([disabled])')
    // No scrolling: on a phone the dialog opens at its top, where the stored values start.
    target?.focus({ preventScroll: true })
  }, [])
  return ref
}
