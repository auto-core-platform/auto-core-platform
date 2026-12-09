import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ReportSiteSelect } from './report-site-scope'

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
