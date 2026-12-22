import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CustomFieldDefinition } from '@/api/custom-fields'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CustomFieldListFilters } from './CustomFieldListFilters'

registerGermanUiForTests()

const dateDefinition = { id: 'cf-1', key: 'inspection', label: 'Prüftermin', type: 'DATE' } as CustomFieldDefinition

describe('CustomFieldListFilters date filter', () => {
  it('WHEN a DATE field is filtered THEN the bounds are typed as TT.MM.JJJJ and submitted as ISO', () => {
    const onApply = vi.fn()
    render(<CustomFieldListFilters definitions={[dateDefinition]} filters={new URLSearchParams('cf.inspection[gte]=2026-01-31')} onApply={onApply} />)
    fireEvent.click(screen.getByRole('button', { name: 'Eigene Felder' }))

    const from = screen.getByRole('textbox', { name: 'Von' })
    expect(from).toHaveValue('31.01.2026')
    expect(document.querySelector('input[type="date"]')).toBeNull()
    fireEvent.change(screen.getByRole('textbox', { name: 'Bis' }), { target: { value: '15.02.2026' } })
    fireEvent.click(screen.getByRole('button', { name: 'Anwenden' }))

    const applied = onApply.mock.calls[0]?.[0] as URLSearchParams
    expect(applied.get('cf.inspection[gte]')).toBe('2026-01-31')
    expect(applied.get('cf.inspection[lte]')).toBe('2026-02-15')
  })
})

describe('CustomFieldListFilters retired options', () => {
  it('WHEN an option was removed THEN it can still be filtered and is marked', () => {
    const definition = { id: 'cf-2', key: 'kartentyp', label: 'Kartentyp', type: 'SELECT', options: ['Silber'], retired_options: ['Gold'] } as CustomFieldDefinition
    const onApply = vi.fn()
    render(<CustomFieldListFilters definitions={[definition]} filters={new URLSearchParams()} onApply={onApply} />)
    fireEvent.click(screen.getByRole('button', { name: 'Eigene Felder' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gold (nicht mehr wählbar)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Anwenden' }))

    expect((onApply.mock.calls[0]?.[0] as URLSearchParams).getAll('cf.kartentyp[in]')).toEqual(['Gold'])
  })
})
