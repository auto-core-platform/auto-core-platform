import { useEffect, useRef } from 'react'

/**
 * Focuses the element as soon as it appears. A dialog focuses its field only when it opens, so a field that shows up
 * later in the same dialog (the reason step) takes the focus itself (AUT-2624).
 */
export function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    ref.current?.focus()
  }, [])
  return ref
}
