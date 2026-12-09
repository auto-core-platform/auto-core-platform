import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@/lib/i18n'
import { BoardDayNav } from './BoardDayNav'
import { parseBoardDate, useBoardDay } from './useBoardDay'

function Harness() {
  const day = useBoardDay()
  const location = useLocation()
  return (
    <>
      <BoardDayNav date={day.date} isToday={day.isToday} onChange={day.setDate} />
      <output data-testid="day">{day.date}</output>
      <output data-testid="search">{location.search}</output>
    </>
  )
}

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Harness />
    </MemoryRouter>,
  )
}

describe('useBoardDay / BoardDayNav', () => {
  beforeEach(() => {
    // 23:30Z on the 6th is already the 7th in Vienna.
    vi.useFakeTimers({ now: new Date('2026-12-06T23:30:00.000Z'), toFake: ['Date'] })
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('WHEN no date is in the URL THEN the board shows today in Vienna and the URL stays clean', () => {
    renderAt('/workshop/board')
    expect(screen.getByTestId('day').textContent).toBe('2026-12-07')
    expect(screen.getByTestId('search').textContent).toBe('')
    expect(screen.getByRole('button', { name: 'Heute' })).toBeDisabled()
  })

  it('WHEN ?date= is set THEN that day is shown (reload keeps it)', () => {
    renderAt('/workshop/board?date=2026-12-10')
    expect(screen.getByTestId('day').textContent).toBe('2026-12-10')
    expect(screen.getByRole('button', { name: 'Heute' })).toBeEnabled()
  })

  it('WHEN ?date= is not a real date THEN it falls back to today', () => {
    renderAt('/workshop/board?date=2026-02-31')
    expect(screen.getByTestId('day').textContent).toBe('2026-12-07')
  })

  it('WHEN next/previous/today are used THEN the day and ?date= follow', () => {
    renderAt('/workshop/board')
    fireEvent.click(screen.getByRole('button', { name: 'Nächster Tag' }))
    expect(screen.getByTestId('day').textContent).toBe('2026-12-08')
    expect(screen.getByTestId('search').textContent).toBe('?date=2026-12-08')
    fireEvent.click(screen.getByRole('button', { name: 'Vorheriger Tag' }))
    fireEvent.click(screen.getByRole('button', { name: 'Vorheriger Tag' }))
    expect(screen.getByTestId('search').textContent).toBe('?date=2026-12-06')
    fireEvent.click(screen.getByRole('button', { name: 'Heute' }))
    expect(screen.getByTestId('search').textContent).toBe('')
  })

  it('parseBoardDate rejects malformed input', () => {
    expect(parseBoardDate(null)).toBeNull()
    expect(parseBoardDate('07.12.2026')).toBeNull()
    expect(parseBoardDate('2026-12-07')).toBe('2026-12-07')
  })
})
