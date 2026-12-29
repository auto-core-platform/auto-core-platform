import { useRef } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useListReturnPosition } from './useListReturnPosition'
import { clearListScrollAnchors, readListReturnPosition } from '@/lib/list-scroll-anchors'

function List() {
  const ref = useRef<HTMLDivElement | null>(null)
  const navigate = useNavigate()
  useListReturnPosition(ref, true)
  return (
    <div ref={ref}>
      <div>
        <table>
          <tbody>
            <tr data-table-row="true" data-row-id="row-7">
              <td>
                <button onClick={() => navigate('/detail')}>open</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <button onClick={() => navigate('/list?peek=row-7')}>peek</button>
      <button onClick={() => navigate('/detail')}>elsewhere</button>
    </div>
  )
}

function Detail() {
  const navigate = useNavigate()
  return (
    <>
      <button onClick={() => navigate(-1)}>back</button>
      <button onClick={() => navigate('/list')}>menu</button>
    </>
  )
}

function renderApp() {
  window.history.pushState({}, '', '/list')
  return render(
    <MemoryRouter initialEntries={['/list']}>
      <Routes>
        <Route path="/list" element={<List />} />
        <Route path="/detail" element={<Detail />} />
      </Routes>
    </MemoryRouter>,
  )
}

const box = () => document.querySelector('table')!.parentElement!
const row = () => document.querySelector('[data-row-id="row-7"]')!

function scrollListAndOpen() {
  box().scrollTop = 640
  fireEvent.scroll(box())
  fireEvent.pointerDown(screen.getByRole('button', { name: 'open' }))
  fireEvent.click(screen.getByRole('button', { name: 'open' }))
}

const nextFrames = () => act(() => vi.advanceTimersByTimeAsync(500))

describe('useListReturnPosition (AUT-4026)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    clearListScrollAnchors()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('WHEN the user comes back THEN the table is scrolled as before and the row used last is marked for a moment', async () => {
    renderApp()
    scrollListAndOpen()
    fireEvent.click(screen.getByRole('button', { name: 'back' }))
    await nextFrames()

    expect(box().scrollTop).toBe(640)
    expect(row()).toHaveAttribute('data-returned', 'true')
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(row()).not.toHaveAttribute('data-returned')
  })

  it('WHEN the list is opened anew from the menu THEN it starts at the top', async () => {
    renderApp()
    scrollListAndOpen()
    fireEvent.click(screen.getByRole('button', { name: 'menu' }))
    await nextFrames()

    expect(box().scrollTop).toBe(0)
    expect(row()).not.toHaveAttribute('data-returned')
  })

  it('WHEN a preview panel adds its parameter THEN the saved place belongs to the list itself', () => {
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'peek' }))
    fireEvent.pointerDown(screen.getByRole('button', { name: 'open' }))

    expect(readListReturnPosition('/list?')).toMatchObject({ rowId: 'row-7' })
  })
})
