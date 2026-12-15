import type { TourHighlighter } from './demo-agent-highlight'

const CLICK_FLASH_MS = 350
const TYPING_DURATION_MS = 350

const CLICKABLE_SELECTOR = 'button, [role="tab"], a[href]'
const FIELD_SELECTOR = 'input, textarea'

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

/** The element the agent clicks: the anchor itself when it is clickable, otherwise its first button, tab or link. */
export function findClickTarget(anchor: Element): HTMLElement | null {
  if (anchor.matches(CLICKABLE_SELECTOR)) return anchor as HTMLElement
  const inner = anchor.querySelector<HTMLElement>(CLICKABLE_SELECTOR)
  if (inner) return inner
  return anchor instanceof HTMLElement ? anchor : null
}

/** The input the agent types into: the anchor itself or the first input/textarea inside it. */
export function findFieldTarget(anchor: Element): HTMLInputElement | HTMLTextAreaElement | null {
  if (anchor instanceof HTMLInputElement || anchor instanceof HTMLTextAreaElement) return anchor
  return anchor.querySelector<HTMLInputElement | HTMLTextAreaElement>(FIELD_SELECTOR)
}

function isDisabled(element: HTMLElement): boolean {
  return element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true'
}

/** Sets the value through the native setter so React's controlled inputs see the change. */
export function setNativeValue(field: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  if (setter) setter.call(field, value)
  else field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Shows the click spot briefly, then clicks. Returns a reason when the element cannot be clicked. */
export async function clickTourAnchor(anchor: Element, highlighter: TourHighlighter): Promise<string | null> {
  const target = findClickTarget(anchor)
  if (!target) return 'it has no clickable element'
  if (isDisabled(target)) return 'it is disabled for the current user or state'
  target.scrollIntoView({ behavior: 'smooth', block: 'center' })
  highlighter.highlight(target)
  await wait(CLICK_FLASH_MS)
  // The overlay must be gone before the click, otherwise a dialog or tab opened by it sits underneath.
  highlighter.clear()
  target.click()
  return null
}

/** Types the value with a short typing effect so viewers can follow it. */
export async function fillTourAnchor(anchor: Element, value: string): Promise<string | null> {
  const field = findFieldTarget(anchor)
  if (!field) return 'it has no input or textarea'
  if (field.disabled || field.readOnly) return 'the field is read-only'
  field.scrollIntoView({ behavior: 'smooth', block: 'center' })
  field.focus()
  const steps = Math.min(value.length, 12)
  for (let step = 1; step < steps; step += 1) {
    setNativeValue(field, value.slice(0, Math.ceil((value.length * step) / steps)))
    await wait(TYPING_DURATION_MS / steps)
  }
  setNativeValue(field, value)
  field.dispatchEvent(new Event('change', { bubbles: true }))
  return null
}
