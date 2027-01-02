import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DocumentTotalsBar, vatLinesFromTaxSummary } from './DocumentTotalsBar'

const isMobile = vi.hoisted(() => ({ value: false }))
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => isMobile.value }))

afterEach(() => {
  isMobile.value = false
  cleanup()
})

const LINES = {
  net: { id: 'net', label: 'Netto', text: '100,00 €' },
  vat: [
    { id: '20', label: 'MwSt. 20 %', text: '16,00 €' },
    { id: '10', label: 'MwSt. 10 %', text: '1,00 €' },
  ],
  gross: { id: 'gross', label: 'Gesamt', text: '117,00 €' },
}

describe('DocumentTotalsBar', () => {
  it('renders net, every VAT line, gross, the hint and exactly the given primary action', () => {
    render(
      <DocumentTotalsBar {...LINES} hint={<p>Über Freigabe</p>} primaryAction={<button type="button">Abrechnung</button>} />,
    )
    const bar = screen.getByTestId('document-totals')
    expect(bar).toHaveAttribute('data-sticky-bottom-chrome')
    expect(screen.getAllByRole('term').map((el) => el.textContent)).toEqual(['Netto', 'MwSt. 20 %', 'MwSt. 10 %', 'Gesamt'])
    expect(screen.getAllByRole('definition').map((el) => el.textContent)).toEqual(['100,00 €', '16,00 €', '1,00 €', '117,00 €'])
    expect(screen.getByText('Über Freigabe')).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('makes net the large amount of a document without VAT, and names it once', () => {
    const open = { id: 'open', label: 'Offener Wert', text: '40,00 €', onPhone: true }
    render(<DocumentTotalsBar net={LINES.net} leading={[open]} compactOnPhone primaryAction={null} />)
    expect(screen.getAllByRole('term').map((el) => el.textContent)).toEqual(['Offener Wert', 'Netto'])
    expect(screen.getByText('100,00 €')).toHaveClass('text-xl')
    expect(screen.getByText('Offener Wert').parentElement).not.toHaveClass('max-md:hidden')
  })

  it.each([
    ['in front of the main action on a wide screen', false, ['Drucken', 'Weiter']],
    ['below the main action on a phone', true, ['Weiter', 'Drucken']],
  ])('puts the quiet actions %s', (_name, phone, order) => {
    isMobile.value = phone
    render(
      <DocumentTotalsBar {...LINES} secondaryRow={<button type="button">Drucken</button>} primaryAction={<button type="button">Weiter</button>} />,
    )
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(order)
  })

  it('keeps only the action where there is no amount at all', () => {
    render(<DocumentTotalsBar primaryAction={<button type="button">Weiter</button>} />)
    expect(screen.queryAllByRole('term')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Weiter' })).toBeInTheDocument()
  })

  it('shows the reason line under a disabled primary action and none while enabled', () => {
    const { rerender } = render(
      <DocumentTotalsBar
        {...LINES}
        primaryAction={<button type="button" disabled aria-describedby="why">Abrechnung</button>}
        disabledReason={{ id: 'why', text: 'Erst alle Aufgaben abschließen' }}
      />,
    )
    expect(screen.getByRole('button', { name: 'Abrechnung' })).toHaveAccessibleDescription('Erst alle Aufgaben abschließen')
    rerender(
      <DocumentTotalsBar {...LINES} primaryAction={<button type="button">Abrechnung</button>} disabledReason={{ id: 'why', text: null }} />,
    )
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  it('renders expanding content below the bar and lets it scroll on phones', () => {
    render(
      <DocumentTotalsBar {...LINES} expanded primaryAction={<span />}>
        <p>Abrechnungsbereich</p>
      </DocumentTotalsBar>,
    )
    expect(screen.getByText('Abrechnungsbereich')).toBeInTheDocument()
    expect(screen.getByTestId('document-totals').className).toContain('max-md:overflow-y-auto')
  })

  it('builds one VAT line per rate of a tax summary', () => {
    const lines = vatLinesFromTaxSummary(
      { buckets: [{ rate: 20, net: 80, tax: 16 }, { rate: 10, net: 10, tax: 1 }] },
      (rate) => `MwSt. ${rate} %`,
      (amount) => `${amount} €`,
    )
    expect(lines.map((line) => [line.id, line.label, line.text])).toEqual([
      ['20', 'MwSt. 20 %', '16 €'],
      ['10', 'MwSt. 10 %', '1 €'],
    ])
  })
})
