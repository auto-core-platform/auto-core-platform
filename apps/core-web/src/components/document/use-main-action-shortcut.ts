import { useEffect, useLayoutEffect, useRef } from 'react'

interface MainActionShortcutOptions {
  /** The button waits for unsaved input. */
  pending?: boolean
  /** How to save that input now, or null when there is none. */
  unsaved?: () => (() => Promise<unknown>) | null | undefined
}

const isOverlayOpen = () => document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null

/** Notes save their own text with Ctrl+Enter; the one-line description of an order line has nothing to save that way. */
const keepsShortcut = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement && !target.hasAttribute('data-main-action-shortcut')

function pressMain(main: HTMLElement) {
  main.focus()
  main.click()
}

/**
 * Ctrl+Enter presses the main action from anywhere on the page, but not through an open dialog or menu. While the button
 * waits for unsaved input it saves that first, and then presses the button if it is still the same step.
 */
export function useMainActionShortcut({ pending = false, unsaved }: MainActionShortcutOptions = {}) {
  const ref = useRef<HTMLDivElement>(null)
  /** Id of the step to press once the input is saved. */
  const waiting = useRef<string | null>(null)
  const latestUnsaved = useRef(unsaved)
  useLayoutEffect(() => {
    latestUnsaved.current = unsaved
  })

  useEffect(() => {
    const saveFirst = async (step: string | undefined) => {
      const save = latestUnsaved.current?.()
      if (!save || !step || waiting.current) return
      waiting.current = step
      if (!(await save().catch(() => null))) waiting.current = null
    }
    const press = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat) return
      if (keepsShortcut(event.target) || isOverlayOpen()) return
      const main = ref.current?.querySelector<HTMLElement>('button, a[href]')
      if (!main) return
      event.preventDefault()
      event.stopPropagation()
      if (main.matches(':disabled')) void saveFirst(main.dataset.actionId)
      else pressMain(main)
    }
    // Captured: a focused menu button would open on Enter first.
    window.addEventListener('keydown', press, true)
    return () => window.removeEventListener('keydown', press, true)
  }, [])

  useEffect(() => {
    if (pending || !waiting.current) return
    const main = ref.current?.querySelector<HTMLElement>('button:not([disabled]), a[href]')
    const isSameStep = main?.dataset.actionId === waiting.current
    waiting.current = null
    if (main && isSameStep && !isOverlayOpen()) pressMain(main)
  }, [pending])
  return ref
}
