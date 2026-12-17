import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clickTourAnchor, fillTourAnchor } from './demo-agent-interact'
import type { TourHighlighter } from './demo-agent-highlight'

function createHighlighter(): TourHighlighter {
  return { highlight: vi.fn(), clear: vi.fn() }
}

describe('demo agent interactions', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Element.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('clicks the first button inside a wrapper anchor after clearing the spotlight', async () => {
    document.body.innerHTML = '<div data-tour="row"><span>label</span><button type="button">open</button></div>'
    const button = document.querySelector('button') as HTMLButtonElement
    const onClick = vi.fn()
    button.addEventListener('click', onClick)
    const highlighter = createHighlighter()

    const result = clickTourAnchor(document.querySelector('[data-tour="row"]') as Element, highlighter)
    await vi.runAllTimersAsync()

    await expect(result).resolves.toBeNull()
    expect(highlighter.highlight).toHaveBeenCalledWith(button)
    expect(highlighter.clear).toHaveBeenCalled()
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('refuses a disabled button', async () => {
    document.body.innerHTML = '<button data-tour="save" disabled>save</button>'

    const result = await clickTourAnchor(document.querySelector('button') as Element, createHighlighter())

    expect(result).toMatch(/disabled/)
  })

  it('types the value into the inner input and fires input and change events', async () => {
    document.body.innerHTML = '<label data-tour="search"><input /></label>'
    const input = document.querySelector('input') as HTMLInputElement
    const onInput = vi.fn()
    const onChange = vi.fn()
    input.addEventListener('input', onInput)
    input.addEventListener('change', onChange)

    const result = fillTourAnchor(document.querySelector('[data-tour="search"]') as Element, 'W-123AB')
    await vi.runAllTimersAsync()

    await expect(result).resolves.toBeNull()
    expect(input.value).toBe('W-123AB')
    expect(onInput).toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('refuses an anchor without a field', async () => {
    document.body.innerHTML = '<div data-tour="card">no field</div>'

    const result = await fillTourAnchor(document.querySelector('div') as Element, 'x')

    expect(result).toMatch(/no input/)
  })
})
