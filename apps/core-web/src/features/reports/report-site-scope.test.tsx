import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ReportSiteScopeLabel, ReportSiteSelect } from './report-site-scope'

const sites = [
  { id: 's-w', name: 'Wien' },
  { id: 's-g', name: 'Graz' },
]

describe('ReportSiteSelect', () => {
  it('is hidden for a user with a single site', () => {
    render(<ReportSiteSelect sites={sites.slice(0, 1)} value="s-w" onChange={vi.fn()} label="Standort" allLabel="Alle meine Standorte" />)
    expect(screen.queryByRole('combobox', { name: 'Standort' })).toBeNull()
  })

  it('offers all sites and each site, and reports the choice', () => {
    const onChange = vi.fn()
    render(<ReportSiteSelect sites={sites} value="ALL" onChange={onChange} label="Standort" allLabel="Alle meine Standorte" />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Standort' }))
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Alle meine Standorte', 'Wien', 'Graz'])
    fireEvent.click(screen.getByRole('option', { name: 'Graz' }))
    expect(onChange).toHaveBeenCalledWith('s-g')
  })
})

describe('ReportSiteScopeLabel', () => {
  const label = (props: { isAll: boolean; name: string | null }) =>
    render(<ReportSiteScopeLabel {...props} allLabel="Alle Standorte" siteLabel="Standort: Graz" />)

  it('says nothing while the name of a single site is not loaded', () => {
    const { container } = label({ isAll: false, name: null })
    expect(container.textContent).toBe('')
  })

  it('names all sites only when all sites are selected', () => {
    label({ isAll: true, name: null })
    expect(screen.getByTestId('reports-site-scope').textContent).toBe('Alle Standorte')
  })

  it('names the selected site', () => {
    label({ isAll: false, name: 'Graz' })
    expect(screen.getByTestId('reports-site-scope').textContent).toBe('Standort: Graz')
  })
})
