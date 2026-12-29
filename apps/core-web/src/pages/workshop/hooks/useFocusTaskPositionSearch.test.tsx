import { act, cleanup, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useFocusTaskPositionSearch } from './useFocusTaskPositionSearch'

function Harness({ onExpand }: { onExpand: (id: string) => void }) {
  const [expanded, setExpanded] = useState<string | null>(null)
  useFocusTaskPositionSearch((id) => {
    onExpand(id)
    setExpanded(id)
  })
  const location = useLocation()
  return (
    <div>
      <div data-testid="search">{location.search}</div>
      <div data-testid="hash">{location.hash}</div>
      {expanded ? (
        <div data-workshop-task-editor={expanded}>
          <input data-line-entry="" aria-label="Position suchen" />
        </div>
      ) : null}
    </div>
  )
}

describe('useFocusTaskPositionSearch (AUT-1918)', () => {
  afterEach(cleanup)

  it('opens the task, puts the cursor in its position search and drops the param', async () => {
    const onExpand = vi.fn()
    render(
      <MemoryRouter initialEntries={['/workshop/orders/o1?focusTask=t1']}>
        <Harness onExpand={onExpand} />
      </MemoryRouter>,
    )

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120))
    })

    expect(onExpand).toHaveBeenCalledWith('t1')
    expect(document.activeElement).toBe(screen.getByLabelText('Position suchen'))
    expect(screen.getByTestId('search').textContent).toBe('')
  })

  it('keeps the estimate anchor when it drops the param', async () => {
    render(
      <MemoryRouter initialEntries={['/workshop/orders/o1?focusTask=t1#estimate-version-1']}>
        <Harness onExpand={vi.fn()} />
      </MemoryRouter>,
    )

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120))
    })

    expect(screen.getByTestId('search').textContent).toBe('')
    expect(screen.getByTestId('hash').textContent).toBe('#estimate-version-1')
  })

  it('does nothing without the param', () => {
    const onExpand = vi.fn()
    render(
      <MemoryRouter initialEntries={['/workshop/orders/o1']}>
        <Harness onExpand={onExpand} />
      </MemoryRouter>,
    )

    expect(onExpand).not.toHaveBeenCalled()
  })
})
