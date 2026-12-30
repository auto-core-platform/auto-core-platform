import { useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useReportTotals, type PageTotals } from './live-totals'
import type { PageAction } from './page-actions'
import { RecordPage } from './RecordPage'

afterEach(cleanup)

const totalsOf = (value: string): PageTotals => ({ net: { id: 'net', label: 'Netto', text: `€ ${value}` } })
const send = (more: Partial<PageAction> = {}): PageAction => ({ id: 'test.send', label: 'Senden', icon: undefined, disabled: false, danger: false, run: vi.fn(), place: 'main', ...more })

/** Reports what is typed, as a line editor does. */
function Editor({ start = '1' }: { start?: string }) {
  const [value, setValue] = useState(start)
  useReportTotals(totalsOf(value))
  return <input aria-label="Preis" value={value} onChange={(event) => setValue(event.target.value)} />
}

function ReadOnlyLines() {
  useReportTotals(totalsOf('5'))
  return <p>Zeilen</p>
}

const inRouter = (ui: React.ReactNode) => <MemoryRouter>{ui}</MemoryRouter>
const frame = (children: React.ReactNode, actions: PageAction[] = [send()]) =>
  inRouter(<RecordPage back={{ to: '/list', label: 'Zurück' }} title="R-1" actions={actions} totals="live">{children}</RecordPage>)
const type = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Preis' }), { target: { value } })
const bar = () => within(screen.getByTestId('document-totals'))

describe('live totals of an editor in the page', () => {
  it('WHEN the user types THEN only the bar shows new amounts, the page around the editor is not drawn again', () => {
    const pageDrawn = vi.fn()
    // The frame asks for its own main button each time it is drawn.
    const frameDrawn = vi.fn(() => <button type="button">Senden</button>)
    function Page() {
      pageDrawn()
      return <RecordPage back={{ to: '/list', label: 'Zurück' }} title="R-1" mainAction={{ button: frameDrawn }} totals="live"><Editor /></RecordPage>
    }
    render(inRouter(<Page />))
    expect(bar().getByText('€ 1')).toBeInTheDocument()
    const before = [pageDrawn.mock.calls.length, frameDrawn.mock.calls.length]
    for (const value of ['12', '123']) {
      type(value)
      expect(bar().getByRole('definition')).toHaveTextContent(`€ ${value}`)
    }
    expect([pageDrawn.mock.calls.length, frameDrawn.mock.calls.length]).toEqual(before)
  })

  it('WHEN the amounts change THEN the main button stays the same element, so it keeps the focus', () => {
    render(frame(<Editor />))
    const button = bar().getByRole('button', { name: 'Senden' })
    button.focus()
    type('2')
    expect(bar().getByRole('button', { name: 'Senden' })).toBe(button)
    expect(button).toHaveFocus()
  })

  it('WHEN the editor is gone THEN its amounts are gone too, and a new one starts with its own', () => {
    const { rerender } = render(frame(<Editor />))
    type('99')
    rerender(frame(<p>Keine Zeilen</p>))
    expect(screen.queryByTestId('document-totals')).toBeNull()
    expect(screen.queryByText('€ 99')).toBeNull()
    rerender(frame(<Editor start="7" />))
    expect(bar().getByText('€ 7')).toBeInTheDocument()
  })

  it('WHEN read-only lines take the place of the editor THEN the bar shows their amounts', () => {
    const { rerender } = render(frame(<Editor />))
    rerender(frame(<ReadOnlyLines />))
    expect(bar().getByRole('definition')).toHaveTextContent('€ 5')
  })

  it('WHEN the page gets a new state of its step THEN the reported amounts stay', () => {
    const { rerender } = render(frame(<Editor />))
    type('42')
    rerender(frame(<Editor />, [send({ disabled: true, reason: 'Adresse fehlt' })]))
    expect(bar().getByText('€ 42')).toBeInTheDocument()
    expect(bar().getByRole('button', { name: 'Senden' })).toHaveAccessibleDescription('Adresse fehlt')
  })

  it('WHEN an editor stands outside a page THEN it works without a bar', () => {
    render(<Editor />)
    type('3')
    expect(screen.getByRole('textbox', { name: 'Preis' })).toHaveValue('3')
  })
})
