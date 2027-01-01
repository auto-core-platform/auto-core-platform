import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { useEmployees } from '@/api/employees'
import { deWorkshop } from '@/test/de-workshop'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ResponsibleEmployeePicker, type ResponsiblePerson } from './ResponsibleEmployeePicker'

registerGermanUiForTests()

const auth = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('@/api/employees', () => ({ useEmployees: vi.fn() }))

const copy = deWorkshop.serviceAdvisor
const employee = (id: string, name: string, role: string, isActive = true) => ({ id, name, role, isActive })

beforeEach(() => {
  auth.role = 'SALES'
  vi.mocked(useEmployees).mockReturnValue({
    data: {
      data: [
        employee('e1', 'Bernd Lager', 'PARTS'),
        employee('e2', 'Zoe Annahme', 'SERVICE_ADVISOR'),
        employee('e3', 'Eva Annahme', 'SERVICE_ADVISOR'),
        employee('e4', 'Karl Frueher', 'SERVICE_ADVISOR', false),
      ],
    },
  } as never)
})

function renderPicker(person: ResponsiblePerson) {
  const onChange = vi.fn()
  render(
    <ResponsibleEmployeePicker
      person={person}
      emptyText="offen"
      noneLabel={copy.none}
      ariaLabel={copy.label}
      pending={false}
      onChange={onChange}
    />,
  )
  return onChange
}

const open = () => fireEvent.click(screen.getByRole('button', { name: copy.label }))
const choices = () => screen.getAllByRole('option').map((option) => option.textContent)

describe('ResponsibleEmployeePicker (AUT-4906)', () => {
  it('offers nobody, then the service advisors, then the other active employees', () => {
    const onChange = renderPicker({ id: null })
    open()

    expect(choices()).toEqual([copy.none, 'Eva Annahme', 'Zoe Annahme', 'Bernd Lager'])
    fireEvent.click(screen.getByRole('option', { name: 'Zoe Annahme' }))
    expect(onChange).toHaveBeenCalledWith('e2')
  })

  it('shows a former employee as the current value and does not offer that person again', () => {
    const onChange = renderPicker({ id: 'e4', name: 'Karl Frueher', active: false })
    expect(screen.getByRole('button', { name: copy.label })).toHaveTextContent('Karl Frueher (inaktiv)')
    open()

    expect(choices().join()).not.toContain('Karl')
    fireEvent.click(screen.getByRole('option', { name: copy.none }))
    expect(onChange).toHaveBeenCalledWith(null)
  })

  it('is plain text and requests no employees without the right to read them', () => {
    auth.role = 'ACCOUNTING'
    renderPicker({ id: 'e2', name: 'Zoe Annahme', active: true })

    expect(screen.getByText('Zoe Annahme')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(useEmployees).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }))
  })
})
