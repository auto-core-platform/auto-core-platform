import { useEffect } from 'react'

/**
 * AUT-2652: the palette host unmounts its dialog on close, so Radix cannot hand focus back.
 * Remembers the element focused when `open` turns true and focuses it again after the close.
 */
export function useRestoreFocusOnClose(open: boolean) {
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement
    return () => {
      if (!(opener instanceof HTMLElement) || opener === document.body) return
      // After Radix's own unmount focus step, which would otherwise leave focus on <body>.
      requestAnimationFrame(() => {
        if (opener.isConnected && !document.activeElement?.closest('[role=dialog]')) opener.focus({ preventScroll: true })
      })
    }
  }, [open])
}
