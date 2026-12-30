import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useRevealLinkedLine } from './useRevealLinkedLine'

function Page({ expandTask }: { expandTask: (taskId: string) => void }) {
  useRevealLinkedLine(expandTask)
  return (
    <>
      <div data-line-item-id="line-1" tabIndex={-1} />
      <div data-line-item-id="line-2" tabIndex={-1}>
        <div data-line-price>
          <input defaultValue="0" />
        </div>
      </div>
      <output>{useLocation().search}</output>
    </>
  )
}

describe('useRevealLinkedLine (AUT-4400)', () => {
  afterEach(cleanup)

  it('opens the task, focuses the line and drops only its own parameters', async () => {
    const expandTask = vi.fn()
    const { container } = render(
      <MemoryRouter initialEntries={['/workshop/orders/o1?task=task-1&line=line-1&q=a']}>
        <Page expandTask={expandTask} />
      </MemoryRouter>,
    )

    expect(expandTask).toHaveBeenCalledWith('task-1')
    await waitFor(() => expect(container.querySelector('[data-line-item-id]')).toHaveFocus())
    expect(screen.getByRole('status')).toHaveTextContent('?q=a')
  })

  it('AUT-4774: with field=price puts the cursor into the price field of the line and drops the parameter', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/workshop/orders/o1?task=task-1&line=line-2&field=price']}>
        <Page expandTask={vi.fn()} />
      </MemoryRouter>,
    )

    await waitFor(() => expect(container.querySelector('[data-line-price] input')).toHaveFocus())
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('AUT-4774: a read-only price leaves the focus on the line', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/workshop/orders/o1?task=task-1&line=line-1&field=price']}>
        <Page expandTask={vi.fn()} />
      </MemoryRouter>,
    )

    await waitFor(() => expect(container.querySelector('[data-line-item-id="line-1"]')).toHaveFocus())
  })

  it('does nothing without both parameters', () => {
    const expandTask = vi.fn()
    render(
      <MemoryRouter initialEntries={['/workshop/orders/o1?task=task-1']}>
        <Page expandTask={expandTask} />
      </MemoryRouter>,
    )

    expect(expandTask).not.toHaveBeenCalled()
  })
})
