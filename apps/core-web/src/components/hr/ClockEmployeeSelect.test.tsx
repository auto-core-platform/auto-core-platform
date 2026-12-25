import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ClockEmployeeSelect } from './ClockEmployeeSelect'

registerGermanUiForTests()

const EMPLOYEES = [
  { id: 'a', name: 'Thomas Brunner', isActive: true },
  { id: 'b', name: 'Stefan Wallner', isActive: true },
  { id: 'c', name: 'Stefan Alt', isActive: false },
]

function setup() {
  const onChange = vi.fn()
  render(<ClockEmployeeSelect employees={EMPLOYEES} value='a' disabled={false} onChange={onChange} />)
  const search = screen.getByRole('searchbox', { name: 'Name suchen' })
  return {
    onChange,
    search,
    type: (value: string) => fireEvent.change(search, { target: { value } }),
    options: () => screen.getAllByRole('option').map((option) => option.textContent),
  }
}

describe('ClockEmployeeSelect (AUT-3026)', () => {
  afterEach(cleanup)

  it('WHEN a name is typed THEN the select offers the matches and keeps the chosen person', () => {
    const { type, options } = setup()
    type('stefan')

    expect(options()).toEqual(['Thomas Brunner', 'Stefan Wallner', 'Stefan Alt (inaktiv)'])
    expect(screen.getByRole('status')).toHaveTextContent('2 Treffer')
    expect(screen.getByLabelText('Mitarbeiter')).toHaveValue('a')
  })

  it('WHEN Enter is pressed with one match THEN that person is chosen, with several none', () => {
    const { type, search, onChange } = setup()
    type('stefan')
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onChange).not.toHaveBeenCalled()

    type('wall')
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('b')
  })

  it('WHEN nobody matches THEN it says so and the chosen person stays, in DE and EN', async () => {
    const { type, options } = setup()
    type('xyz')

    expect(screen.getByRole('status')).toHaveTextContent('Keine Treffer')
    expect(options()).toEqual(['Thomas Brunner'])

    await changeUiLanguage('en')
    expect(screen.getByRole('status')).toHaveTextContent('No matches')
    expect(screen.getByRole('searchbox', { name: 'Search name' })).toBeInTheDocument()
    await changeUiLanguage('de')
  })
})
