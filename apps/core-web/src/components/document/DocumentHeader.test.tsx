import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { ProgressSteps } from '@/components/ui/progress-steps'
import { DocumentHeader } from './DocumentHeader'

afterEach(cleanup)

describe('DocumentHeader', () => {
  it('renders title as h1 with badge, subtitle, progress and secondary actions', () => {
    render(
      <DocumentHeader
        breadcrumbs={<nav aria-label="Pfad" />}
        title="WO-1"
        badge={<span>In Bearbeitung</span>}
        subtitle="Kunde · Fahrzeug · W-1"
        progress={<ProgressSteps steps={[{ id: 'a', label: 'Geplant' }, { id: 'b', label: 'Annahme' }]} current={0} label="Fortschritt" />}
        actions={<button type="button">Drucken</button>}
      />,
    )
    expect(screen.getByRole('heading', { level: 1, name: 'WO-1' })).toBeInTheDocument()
    expect(screen.getByText('In Bearbeitung')).toBeInTheDocument()
    expect(screen.getByText('Kunde · Fahrzeug · W-1')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Fortschritt' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Drucken' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Pfad' })).toBeInTheDocument()
  })

  it('renders the next-step line above the progress', () => {
    render(
      <DocumentHeader
        title="WO-1"
        nextStep={<p data-testid="next">Nächster Schritt</p>}
        progress={<ProgressSteps steps={[{ id: 'a', label: 'Geplant' }]} current={0} label="Fortschritt" />}
      />,
    )
    const rows = screen.getByTestId('document-header-rows')
    expect([...rows.children].map((el) => el.getAttribute('data-testid') ?? el.getAttribute('aria-label'))).toEqual([
      'next',
      'Fortschritt',
    ])
  })

  it('renders only the title when nothing else is given', () => {
    render(<DocumentHeader title="Nur Titel" />)
    expect(screen.getByRole('heading', { level: 1, name: 'Nur Titel' })).toBeInTheDocument()
    expect(screen.queryByTestId('document-header-rows')).toBeNull()
  })

  it('lets the actions wrap on narrow screens', () => {
    render(<DocumentHeader title="T" actions={<button type="button">A</button>} />)
    expect(screen.getByRole('button', { name: 'A' }).parentElement).toHaveClass('flex-wrap')
    expect(screen.getByRole('button', { name: 'A' }).parentElement).not.toHaveClass('max-sm:order-last')
  })

  it('puts the actions below the next-step line on phones', () => {
    render(
      <DocumentHeader title="T" nextStep={<p>Nächster Schritt</p>} actions={<button type="button">A</button>} />,
    )
    const actions = screen.getByRole('button', { name: 'A' }).parentElement!
    expect(actions).toHaveClass('max-sm:order-last')
    expect(actions.parentElement).toHaveClass('max-sm:contents')
  })
})
