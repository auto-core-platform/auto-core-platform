import type { TourHighlighter } from './demo-agent-highlight'
import { setNativeValue } from './demo-agent-interact'

/**
 * Generic page control for the demo agent: every visible button, field, select and option can be listed, clicked,
 * filled or chosen by its visible label. Demo only, so there is deliberately no block list.
 */

const CONTROL_SELECTOR = [
  'button',
  'a[href]',
  'input:not([type="hidden"])',
  'textarea',
  'select',
  '[role="button"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="combobox"]',
  '[role="option"]',
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '[role="menuitemcheckbox"]',
  '[role="treeitem"]',
  '[cmdk-item]',
  // Clickable rows of the app's data tables (pick list, order lists) open their record.
  'tr[data-table-row].cursor-pointer',
].join(', ')

const OPTION_SELECTOR =
  '[role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [cmdk-item], [role="treeitem"]'

/** Marks the demo widget itself, so the agent never lists or clicks its own controls. */
export const DEMO_WIDGET_ATTRIBUTE = 'data-demo-agent-widget'
const REF_ATTRIBUTE = 'data-demo-ref'
const MAX_LISTED_CONTROLS = 150
const MAX_LABEL_CHARS = 70
const SCREEN_TEXT_MAX_CHARS = 4500
const CLICK_FLASH_MS = 300
const OPTION_WAIT_MS = 2000

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim()
const comparable = (text: string) => normalize(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

let nextRef = 1

function isVisible(element: HTMLElement): boolean {
  // The sidebar menu is reached with navigateTo; listing it would bury the page's own controls.
  if (element.closest(`[${DEMO_WIDGET_ATTRIBUTE}], [data-sidebar="sidebar"], [data-slot="sidebar"]`)) return false
  // Radix hides everything outside an open dialog with aria-hidden/inert, which keeps the list on the dialog.
  if (element.closest('[aria-hidden="true"], [inert]')) return false
  if (element.getClientRects().length === 0) return false
  const style = window.getComputedStyle(element)
  if (style.visibility === 'hidden') return false
  // Visually hidden native inputs (custom checkboxes, radios) are reached through their label.
  if (element instanceof HTMLInputElement && (element.type === 'checkbox' || element.type === 'radio')) {
    const rect = element.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return false
  }
  return true
}

function textOfIds(ids: string): string {
  return ids
    .split(/\s+/)
    .map((id) => document.getElementById(id)?.innerText ?? '')
    .join(' ')
}

function fieldLabel(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): string {
  const fromLabels = [...(element.labels ?? [])].map((label) => label.innerText).join(' ')
  if (normalize(fromLabels)) return fromLabels
  const placeholder = 'placeholder' in element ? element.placeholder : ''
  return placeholder || element.title || element.name || ''
}

/** A form label next to the control (shadcn fields often do not link label and trigger). */
function nearbyLabel(element: HTMLElement): string {
  let container = element.parentElement
  for (let depth = 0; container && depth < 3; depth += 1) {
    const label = container.querySelector('label')
    if (label && !label.contains(element) && !label.querySelector(CONTROL_SELECTOR)) {
      const forId = label.htmlFor
      if (!forId || forId === element.id) return normalize(label.innerText)
    }
    container = container.parentElement
  }
  return ''
}

const isDropdown = (element: HTMLElement) => element.getAttribute('role') === 'combobox' && element.tagName !== 'INPUT'

/** The label a person would read for this control. */
export function controlLabel(element: HTMLElement): string {
  if (isDropdown(element)) {
    const own = [...((element as HTMLButtonElement).labels ?? [])].map((label) => label.innerText).join(' ')
    const label = normalize(own) || nearbyLabel(element) || element.getAttribute('aria-label') || ''
    if (label) return normalize(label).slice(0, MAX_LABEL_CHARS)
  }
  const aria = element.getAttribute('aria-label')
  if (aria && normalize(aria)) return normalize(aria).slice(0, MAX_LABEL_CHARS)
  const labelledBy = element.getAttribute('aria-labelledby')
  if (labelledBy && normalize(textOfIds(labelledBy))) return normalize(textOfIds(labelledBy)).slice(0, MAX_LABEL_CHARS)
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    return normalize(fieldLabel(element) || nearbyLabel(element)).slice(0, MAX_LABEL_CHARS)
  }
  if (element instanceof HTMLTableRowElement) {
    const cells = [...element.cells].map((cell) => normalize(cell.innerText)).filter(Boolean)
    return cells.join(' · ').slice(0, MAX_LABEL_CHARS)
  }
  const text = normalize(element.innerText || element.textContent || '')
  return (text || element.title || element.getAttribute('data-tour') || '').slice(0, MAX_LABEL_CHARS)
}

function controlKind(element: HTMLElement): string {
  const role = element.getAttribute('role')
  if (element instanceof HTMLSelectElement) return 'select'
  if (element instanceof HTMLTextAreaElement) return 'textbox'
  if (element instanceof HTMLInputElement) {
    if (element.type === 'checkbox' || element.type === 'radio') return element.type
    if (element.type === 'number') return 'number'
    if (element.type === 'date' || element.type === 'time' || element.type === 'datetime-local') return element.type
    if (element.type === 'file') return 'file'
    return 'textbox'
  }
  if (role === 'combobox') return 'dropdown'
  if (role && role !== 'button') return role
  if (element.hasAttribute('cmdk-item')) return 'option'
  if (element instanceof HTMLTableRowElement) return 'row'
  if (element instanceof HTMLAnchorElement) return 'link'
  if (element.getAttribute('aria-haspopup')) return 'dropdown'
  return 'button'
}

function controlState(element: HTMLElement): string {
  const parts: string[] = []
  if (element instanceof HTMLSelectElement) {
    parts.push(`value "${normalize(element.selectedOptions[0]?.text ?? '')}"`)
    const options = [...element.options].map((option) => normalize(option.text)).filter(Boolean)
    parts.push(`options: ${options.slice(0, 12).join(' / ')}`)
  } else if (element instanceof HTMLInputElement && (element.type === 'checkbox' || element.type === 'radio')) {
    parts.push(element.checked ? 'checked' : 'unchecked')
  } else if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    parts.push(element.value ? `value "${normalize(element.value).slice(0, 40)}"` : 'empty')
    if (element.required || element.getAttribute('aria-required') === 'true') parts.push('required')
  } else {
    if (isDropdown(element)) parts.push(`value "${normalize(element.innerText).slice(0, 40)}"`)
    const checked = element.getAttribute('aria-checked') ?? element.getAttribute('aria-pressed')
    if (checked) parts.push(checked === 'true' ? 'on' : 'off')
    const selected = element.getAttribute('aria-selected') ?? element.getAttribute('data-state')
    if (selected === 'true' || selected === 'active' || selected === 'checked') parts.push('selected')
    if (element.getAttribute('aria-expanded') === 'true') parts.push('open')
  }
  if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') parts.push('disabled')
  return parts.join(', ')
}

/** Visible controls in document order. A control inside another listed control (e.g. a button in a row) stays. */
export function collectControls(root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)].filter(isVisible)
}

function refOf(element: HTMLElement): string {
  let ref = element.getAttribute(REF_ATTRIBUTE)
  if (!ref) {
    ref = `c${nextRef}`
    nextRef += 1
    element.setAttribute(REF_ATTRIBUTE, ref)
  }
  return ref
}

function describe(element: HTMLElement): string {
  const state = controlState(element)
  return `${refOf(element)} ${controlKind(element)} "${controlLabel(element) || '(no label)'}"${state ? ` [${state}]` : ''}`
}

/** One line per control: ref, kind, label and state. The agent passes the ref or the label back. */
export function listControlsText(filter = ''): string {
  const wanted = comparable(filter)
  const controls = collectControls().filter((element) => !wanted || comparable(controlLabel(element)).includes(wanted))
  if (controls.length === 0) {
    return filter ? `No visible control matches "${filter}".` : 'No visible controls on this page.'
  }
  const lines = controls.slice(0, MAX_LISTED_CONTROLS).map(describe)
  const more =
    controls.length > MAX_LISTED_CONTROLS ? `\n… ${controls.length - MAX_LISTED_CONTROLS} more; pass a filter.` : ''
  const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]')
  const header = dialog && isVisible(dialog as HTMLElement) ? 'A dialog is open; its controls:\n' : ''
  return `${header}${lines.join('\n')}${more}`
}

/** Finds a control by ref (c12) or by label: exact match first, then starts-with, then contains. */
export function findControl(query: string, candidates: HTMLElement[] = collectControls()): HTMLElement | null {
  const trimmed = query.trim()
  if (/^c\d+$/.test(trimmed)) {
    const byRef = document.querySelector<HTMLElement>(`[${REF_ATTRIBUTE}="${trimmed}"]`)
    if (byRef && isVisible(byRef)) return byRef
  }
  const wanted = comparable(trimmed)
  if (!wanted) return null
  const labelled = candidates.map((element) => ({ element, label: comparable(controlLabel(element)) }))
  // A dropdown can also be named by the value it shows.
  const shown = candidates.filter(isDropdown).map((element) => ({ element, label: comparable(element.innerText) }))
  return (
    labelled.find((entry) => entry.label === wanted)?.element ??
    shown.find((entry) => entry.label === wanted)?.element ??
    labelled.find((entry) => entry.label.startsWith(wanted))?.element ??
    labelled.find((entry) => entry.label.includes(wanted))?.element ??
    null
  )
}

/** Pointer events first: Radix selects and menus open on pointerdown and pick an item on pointerup. */
export function pressElement(element: HTMLElement): void {
  // A link only needs its click; pointer events on a draggable card (workshop board) start a drag that swallows it.
  if (element instanceof HTMLAnchorElement && element.hasAttribute('href')) {
    element.click()
    return
  }
  // Real coordinates matter: a Radix select ignores a pointerup within 10px of the pointerdown that opened it.
  const rect = element.getBoundingClientRect()
  const init = {
    bubbles: true,
    cancelable: true,
    composed: true,
    button: 0,
    pointerType: 'mouse',
    isPrimary: true,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  }
  element.dispatchEvent(new PointerEvent('pointerdown', init))
  element.dispatchEvent(new MouseEvent('mousedown', init))
  element.dispatchEvent(new PointerEvent('pointerup', init))
  element.dispatchEvent(new MouseEvent('mouseup', init))
  element.click()
}

/** Radix select and menu items pick reliably on Enter; command-picker items on click. */
async function chooseOption(option: HTMLElement): Promise<void> {
  if (!option.hasAttribute('cmdk-item')) {
    option.focus()
    option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await wait(150)
    if (!option.isConnected || option.getClientRects().length === 0) return
  }
  pressElement(option)
}

async function flashAndPress(element: HTMLElement, highlighter: TourHighlighter): Promise<void> {
  element.scrollIntoView({ behavior: 'smooth', block: 'center' })
  highlighter.highlight(element)
  await wait(CLICK_FLASH_MS)
  highlighter.clear()
  pressElement(element)
}

export async function clickControl(query: string, highlighter: TourHighlighter): Promise<string> {
  const element = findControl(query)
  if (!element) return `No visible control matches "${query}". Call listControls to see the page's controls.`
  if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') {
    return `"${controlLabel(element)}" is disabled right now.`
  }
  const label = controlLabel(element)
  await flashAndPress(element, highlighter)
  return `Clicked ${controlKind(element)} "${label}".`
}

export async function fillControl(query: string, value: string, highlighter: TourHighlighter): Promise<string> {
  const fields = collectControls().filter(
    (element) =>
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element.isContentEditable ||
      element.getAttribute('role') === 'combobox',
  )
  const element = findControl(query, fields) ?? findControl(query)
  if (!element) return `No visible field matches "${query}". Call listControls to see the page's fields.`
  const field =
    element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
      ? element
      : element.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
  if (!field) return `"${controlLabel(element)}" is not a text field. Use clickControl or selectOption instead.`
  if (field.disabled || field.readOnly) return `"${controlLabel(element)}" is read-only right now.`
  highlighter.clear()
  field.scrollIntoView({ behavior: 'smooth', block: 'center' })
  field.focus()
  const steps = Math.min(value.length, 10)
  for (let step = 1; step < steps; step += 1) {
    setNativeValue(field, value.slice(0, Math.ceil((value.length * step) / steps)))
    await wait(30)
  }
  setNativeValue(field, value)
  field.dispatchEvent(new Event('change', { bubbles: true }))
  field.dispatchEvent(new FocusEvent('blur', { bubbles: false }))
  field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  return `Typed "${value}" into "${controlLabel(element)}".`
}

function setSelectValue(select: HTMLSelectElement, option: string): string | null {
  const wanted = comparable(option)
  const match =
    [...select.options].find((entry) => comparable(entry.text) === wanted) ??
    [...select.options].find((entry) => comparable(entry.text).includes(wanted)) ??
    [...select.options].find((entry) => comparable(entry.value) === wanted)
  if (!match) return null
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
  if (setter) setter.call(select, match.value)
  else select.value = match.value
  select.dispatchEvent(new Event('input', { bubbles: true }))
  select.dispatchEvent(new Event('change', { bubbles: true }))
  return normalize(match.text)
}

async function waitForOption(option: string): Promise<HTMLElement | null> {
  const started = Date.now()
  while (Date.now() - started < OPTION_WAIT_MS) {
    const options = [...document.querySelectorAll<HTMLElement>(OPTION_SELECTOR)].filter(
      (element) => element.getClientRects().length > 0 && !element.closest(`[${DEMO_WIDGET_ATTRIBUTE}]`),
    )
    const found = findControl(option, options)
    if (found) return found
    await wait(120)
  }
  return null
}

/**
 * Chooses an option: in a native select, in a dropdown that opens a list (Radix select, menu, command picker),
 * or, without a control, in a list that is already open.
 */
function openOptions(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(OPTION_SELECTOR)].filter(
    (element) => element.getClientRects().length > 0,
  )
}

/** Escape closes a Radix select, menu or popover; it listens on the focused element inside the list. */
async function closeOpenList(): Promise<void> {
  const target = document.activeElement ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
  await wait(CLICK_FLASH_MS)
}

export async function selectOption(query: string, option: string, highlighter: TourHighlighter): Promise<string> {
  if (!option) return 'No option was given.'
  if (query) {
    const element = findControl(query)
    if (element instanceof HTMLSelectElement) {
      const chosen = setSelectValue(element, option)
      if (!chosen) return `"${controlLabel(element)}" has no option "${option}". ${controlState(element)}.`
      return `Selected "${chosen}" in "${controlLabel(element)}".`
    }
    // A list that is already open and holds the option is used as is: pressing its control again would close it.
    // An open list also hides the rest of the page, so its own control may not be found until it is closed.
    if (!findControl(option, openOptions())) {
      if (openOptions().length) await closeOpenList()
      const control = element ?? findControl(query)
      if (!control) return `No visible control matches "${query}". Call listControls to see the page's controls.`
      await flashAndPress(control, highlighter)
    }
  }
  const target = await waitForOption(option)
  if (!target) {
    const open = openOptions()
      .map((element) => controlLabel(element))
      .filter(Boolean)
    if (!open.length)
      return `No list opened${query ? ` from "${query}"` : ''}. Call listControls to see the page's controls.`
    await closeOpenList()
    return `No option "${option}" in the list, so it was closed again. Options: ${open.slice(0, 25).join(' / ')}. Pick the closest one and put the exact words into a note field.`
  }
  const label = controlLabel(target)
  target.scrollIntoView({ block: 'nearest' })
  highlighter.highlight(target)
  await wait(CLICK_FLASH_MS)
  highlighter.clear()
  await chooseOption(target)
  return `Selected "${label}".`
}

/** The text a viewer sees: the open dialog if there is one, otherwise the main content. */
export function readScreenText(): string {
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].filter(
    (element) => element.getClientRects().length > 0 && !element.closest(`[${DEMO_WIDGET_ATTRIBUTE}]`),
  )
  const root = dialogs.at(-1) ?? document.querySelector<HTMLElement>('main') ?? document.body
  const text = normalize(root.innerText)
  const prefix = dialogs.length ? 'Open dialog: ' : ''
  return text ? `${prefix}${text.slice(0, SCREEN_TEXT_MAX_CHARS)}` : 'The screen shows no text.'
}

const SCROLL_STEP_SHARE = 0.75
const SCROLL_SETTLE_MS = 450

function openDialog(): HTMLElement | null {
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].filter(
    (element) => element.getClientRects().length > 0 && !element.closest(`[${DEMO_WIDGET_ATTRIBUTE}]`),
  )
  return dialogs.at(-1) ?? null
}

function canScroll(element: HTMLElement): boolean {
  if (element.scrollHeight <= element.clientHeight + 20) return false
  const overflow = window.getComputedStyle(element).overflowY
  return overflow === 'auto' || overflow === 'scroll'
}

/** The area a viewer would scroll: the tallest scrollable box in the open dialog or main content, else the page. */
function scrollArea(): HTMLElement {
  const root = openDialog() ?? document.querySelector<HTMLElement>('main') ?? document.body
  const boxes = [root, ...root.querySelectorAll<HTMLElement>('*')].filter(canScroll)
  let parent = root.parentElement
  while (parent) {
    if (canScroll(parent)) boxes.push(parent)
    parent = parent.parentElement
  }
  boxes.sort((a, b) => b.clientHeight - a.clientHeight)
  return boxes[0] ?? (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

/** A heading, label or text block whose text matches, for "scroll to the tyre report". */
function findTextBlock(query: string): HTMLElement | null {
  const wanted = comparable(query)
  const root = openDialog() ?? document.body
  const blocks = [
    ...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, legend, label, [data-tour], th, dt, p'),
  ]
    .filter((element) => element.getClientRects().length > 0 && !element.closest(`[${DEMO_WIDGET_ATTRIBUTE}]`))
    .map((element) => ({ element, text: comparable(element.innerText || element.getAttribute('data-tour') || '') }))
  return (
    blocks.find((entry) => entry.text === wanted)?.element ??
    blocks.find((entry) => entry.text.startsWith(wanted))?.element ??
    blocks.find((entry) => entry.text.includes(wanted))?.element ??
    null
  )
}

function position(area: HTMLElement): string {
  const max = area.scrollHeight - area.clientHeight
  if (max <= 0) return 'The area does not scroll; everything is visible.'
  const percent = Math.round((area.scrollTop / max) * 100)
  if (percent <= 1) return 'Now at the top.'
  if (percent >= 99) return 'Now at the bottom.'
  return `Now at ${percent}% of the way down.`
}

/** Scrolls up, down, to the top or bottom, or to a control, heading or text by its label. */
export async function scrollPage(direction: string, target: string, highlighter: TourHighlighter): Promise<string> {
  if (target.trim()) {
    const element = findControl(target) ?? findTextBlock(target)
    if (!element) return `Nothing visible matches "${target}". Call listControls or readScreen to see the page.`
    element.scrollIntoView({ behavior: 'smooth', block: 'center' })
    highlighter.highlight(element)
    await wait(SCROLL_SETTLE_MS)
    highlighter.clear()
    return `Scrolled to "${normalize(element.innerText || controlLabel(element)).slice(0, MAX_LABEL_CHARS)}".`
  }
  const area = scrollArea()
  const step = area.clientHeight * SCROLL_STEP_SHARE
  const top = { up: area.scrollTop - step, down: area.scrollTop + step, top: 0, bottom: area.scrollHeight }[
    direction.trim().toLowerCase()
  ]
  if (top === undefined) return 'Give direction up, down, top or bottom, or a target to scroll to.'
  area.scrollTo({ top, behavior: 'smooth' })
  await wait(SCROLL_SETTLE_MS)
  return `Scrolled ${direction}${openDialog() ? ' in the open dialog' : ''}. ${position(area)}`
}

const SIGNATURE_POINT_MS = 6

function signatureCanvas(query: string): HTMLCanvasElement | null {
  const canvases = [...document.querySelectorAll<HTMLCanvasElement>('canvas')].filter(isVisible)
  const wanted = comparable(query)
  const label = (canvas: HTMLCanvasElement) => comparable(canvas.getAttribute('aria-label') ?? '')
  return (
    (wanted ? canvases.find((canvas) => label(canvas).includes(wanted)) : undefined) ??
    canvases.find((canvas) => /unterschrift|signature/.test(label(canvas))) ??
    canvases[0] ??
    null
  )
}

/** A handwriting-like path in 0..1 coordinates: a looping name stroke and an underline. */
function signatureStrokes(): Array<Array<[number, number]>> {
  const name: Array<[number, number]> = []
  for (let step = 0; step <= 120; step += 1) {
    const t = step / 120
    const x = 0.1 + t * 0.62 + 0.035 * Math.sin(t * Math.PI * 14)
    const y = 0.48 - 0.2 * Math.sin(t * Math.PI * 7) * (1 - t * 0.4) + 0.06 * Math.cos(t * Math.PI * 14)
    name.push([x, y])
  }
  const underline: Array<[number, number]> = []
  for (let step = 0; step <= 30; step += 1) {
    const t = step / 30
    underline.push([0.14 + t * 0.66, 0.78 - 0.04 * Math.sin(t * Math.PI)])
  }
  return [name, underline]
}

/** Draws a signature into the visible signature canvas with real pointer events, so the page records the ink. */
export async function drawSignature(query: string, highlighter: TourHighlighter): Promise<string> {
  const canvas = signatureCanvas(query)
  if (!canvas) return 'No signature field is visible. Open the step with the signature first.'
  canvas.scrollIntoView({ behavior: 'smooth', block: 'center' })
  highlighter.clear()
  await wait(400)
  // Synthetic pointers have no capture target; shadow the capture calls on this element while drawing.
  const own = canvas as unknown as Record<string, unknown>
  own.setPointerCapture = () => undefined
  own.releasePointerCapture = () => undefined
  own.hasPointerCapture = () => false
  try {
    for (const stroke of signatureStrokes()) {
      const rect = canvas.getBoundingClientRect()
      const event = (type: string, [x, y]: [number, number]) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 1,
            pointerType: 'pen',
            isPrimary: true,
            button: type === 'pointermove' ? -1 : 0,
            buttons: type === 'pointerup' ? 0 : 1,
            clientX: rect.left + x * rect.width,
            clientY: rect.top + y * rect.height,
          }),
        )
      event('pointerdown', stroke[0])
      for (const point of stroke.slice(1)) {
        event('pointermove', point)
        await wait(SIGNATURE_POINT_MS)
      }
      event('pointerup', stroke[stroke.length - 1])
    }
  } finally {
    delete own.setPointerCapture
    delete own.releasePointerCapture
    delete own.hasPointerCapture
  }
  return `Signed in "${canvas.getAttribute('aria-label') ?? 'signature field'}".`
}
