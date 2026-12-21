import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { DocumentNextStep, elapsedSince } from './DocumentNextStep'

registerGermanUiForTests()
afterEach(cleanup)

const now = new Date('2026-12-17T12:00:00.000Z')
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000)

describe('elapsedSince', () => {
  it('uses minutes below an hour (at least 1), hours below a day, then days', () => {
    expect(elapsedSince(ago(0), now)).toEqual({ unit: 'minutes', count: 1 })
    expect(elapsedSince(ago(59), now)).toEqual({ unit: 'minutes', count: 59 })
    expect(elapsedSince(ago(120), now)).toEqual({ unit: 'hours', count: 2 })
    expect(elapsedSince(ago(23 * 60 + 59), now)).toEqual({ unit: 'hours', count: 23 })
    expect(elapsedSince(ago(3 * 24 * 60), now)).toEqual({ unit: 'days', count: 3 })
  })
})

describe('DocumentNextStep', () => {
  it('renders the sentence in a labelled region with the action', () => {
    render(<DocumentNextStep label="Nächster Schritt" text="Alle Aufgaben erledigt" action={<button type="button">Zum Abrechnen</button>} />)
    const region = screen.getByRole('region', { name: 'Nächster Schritt' })
    expect(region).toHaveTextContent('Alle Aufgaben erledigt')
    expect(screen.getByRole('button', { name: 'Zum Abrechnen' })).toBeInTheDocument()
    expect(screen.queryByTestId('next-step-since')).toBeNull()
  })

  it('shows the waiting time relative with the exact time as title', () => {
    render(<DocumentNextStep label="Nächster Schritt" text="Wartet auf Freigabe vom Kunden" since={ago(120)} now={now} />)
    const since = screen.getByTestId('next-step-since')
    expect(since).toHaveTextContent('seit 2 Std.')
    expect(since).toHaveAttribute('title', expect.stringMatching(/17\.12\.2026/))
    expect(since).toHaveAttribute('datetime', ago(120).toISOString())
    expect(screen.getByRole('region')).toHaveTextContent('Wartet auf Freigabe vom Kunden, seit 2 Std.')
  })

  it('uses days with the correct German form', () => {
    render(<DocumentNextStep label="x" text="Wartet" since={ago(24 * 60)} now={now} />)
    expect(screen.getByTestId('next-step-since')).toHaveTextContent('seit 1 Tag')
  })

  it('skips an invalid date and does not take focus', () => {
    render(<DocumentNextStep label="x" text="Wartet" since={new Date('nope')} now={now} />)
    expect(screen.queryByTestId('next-step-since')).toBeNull()
    expect(document.activeElement).toBe(document.body)
  })
})
