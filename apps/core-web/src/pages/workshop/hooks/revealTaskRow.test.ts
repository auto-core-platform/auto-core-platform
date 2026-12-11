import { afterEach, describe, expect, it, vi } from 'vitest'
import { revealTaskRow } from './revealTaskRow'

describe('revealTaskRow (AUT-2029)', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('scrolls the task row into view and focuses it', async () => {
    document.body.innerHTML = '<div data-workshop-task-id="T2" tabindex="-1"></div>'
    const row = document.querySelector<HTMLElement>('[data-workshop-task-id="T2"]')!
    row.scrollIntoView = vi.fn()

    revealTaskRow('T2')

    await vi.waitFor(() => expect(row.scrollIntoView).toHaveBeenCalledWith({ block: 'start' }))
    expect(document.activeElement).toBe(row)
  })

  it('does nothing when the row is not on the page', async () => {
    expect(() => revealTaskRow('missing')).not.toThrow()
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
})
