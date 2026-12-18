import { fireEvent, render, renderHook, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Command, CommandInput } from './command'
import { useCommandFirstHit, useSearchHitKeys } from './use-search-hits'

describe('useCommandFirstHit', () => {
  it('marks the first hit, none for an empty list', () => {
    expect(renderHook(() => useCommandFirstHit(['a', 'b'])).result.current.value).toBe('a')
    expect(renderHook(() => useCommandFirstHit([])).result.current.value).toBe('')
  })
})

function Harness({ hits, onPick, settled = true }: { hits: string[]; onPick: (hit: string) => void; settled?: boolean }) {
  const { listRef, onInputKeyDown } = useSearchHitKeys<string, HTMLUListElement>(hits, onPick, settled)
  return (
    <>
      <input aria-label="q" onKeyDown={onInputKeyDown} />
      <ul ref={listRef}>{hits.map((hit) => <li key={hit}><button type="button">{hit}</button></li>)}</ul>
    </>
  )
}

describe('useCommandFirstHit stale list', () => {
  it('marks nothing while the list is not for the typed term', () => {
    const { result, rerender } = renderHook(({ settled }) => useCommandFirstHit(['a'], settled), { initialProps: { settled: false } })
    expect(result.current.value).toBe('')
    const enter = { key: 'Enter', preventDefault: vi.fn() }
    result.current.onKeyDown(enter as never)
    expect(enter.preventDefault).toHaveBeenCalled()
    rerender({ settled: true })
    expect(result.current.value).toBe('a')
  })
})

describe('useSearchHitKeys', () => {
  it('Enter takes the only hit, never with none or several', () => {
    const onPick = vi.fn()
    const { rerender } = render(<Harness hits={['a']} onPick={onPick} />)
    fireEvent.keyDown(screen.getByLabelText('q'), { key: 'Enter' })
    expect(onPick).toHaveBeenCalledWith('a')
    onPick.mockClear()
    rerender(<Harness hits={[]} onPick={onPick} />)
    fireEvent.keyDown(screen.getByLabelText('q'), { key: 'Enter' })
    rerender(<Harness hits={['a', 'b']} onPick={onPick} />)
    fireEvent.keyDown(screen.getByLabelText('q'), { key: 'Enter' })
    expect(onPick).not.toHaveBeenCalled()
  })

  it('Enter while the typed term is not searched yet takes nothing', () => {
    const onPick = vi.fn()
    render(<Harness hits={['a']} onPick={onPick} settled={false} />)
    fireEvent.keyDown(screen.getByLabelText('q'), { key: 'Enter' })
    expect(onPick).not.toHaveBeenCalled()
  })

  it('ArrowDown enters the list, arrows walk it', () => {
    render(<Harness hits={['a', 'b']} onPick={vi.fn()} />)
    fireEvent.keyDown(screen.getByLabelText('q'), { key: 'ArrowDown' })
    expect(screen.getByRole('button', { name: 'a' })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('button', { name: 'a' }), { key: 'ArrowDown' })
    expect(screen.getByRole('button', { name: 'b' })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('button', { name: 'b' }), { key: 'ArrowUp' })
    expect(screen.getByRole('button', { name: 'a' })).toHaveFocus()
  })
})

describe('CommandInput default label', () => {
  it('keeps an explicit label', () => {
    render(<Command><CommandInput aria-label="Kunde suchen" /></Command>)
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-label', 'Kunde suchen')
  })


  it('never falls back to the English "Search"', () => {
    render(<Command><CommandInput /></Command>)
    expect(screen.queryByRole('combobox', { name: 'Search' })).toBeNull()
    expect(screen.getByRole('combobox')).not.toHaveAttribute('aria-label', 'Search')
  })
})
