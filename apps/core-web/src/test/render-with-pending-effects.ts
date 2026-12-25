import { act } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { onTestFinished, vi } from 'vitest'

/**
 * Renders outside `act`, as the browser does, and returns while the effects of the first render are still pending. With
 * `render` they have always run already, which hides an effect that overwrites the first input of the user.
 */
export async function renderWithPendingEffects(ui: ReactNode): Promise<HTMLElement> {
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  onTestFinished(() => {
    act(() => root.unmount())
    container.remove()
  })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false)
  await new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      observer.disconnect()
      resolve()
    })
    observer.observe(container, { childList: true })
    root.render(ui)
  })
  vi.unstubAllGlobals()
  return container
}
