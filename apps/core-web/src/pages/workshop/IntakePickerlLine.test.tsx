import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deWorkshop } from '@/test/de-workshop'
import { IntakePickerlLine } from './IntakePickerlLine'

const session = vi.hoisted(() => ({ pickerl57a: true }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { effectiveCapabilities: { pickerl57a: session.pickerl57a } } }),
}))

const text = deWorkshop.orderIntake.pickerlDue.due.replace('{{month}}', '06/2020')

describe('IntakePickerlLine (AUT-3922)', () => {
  afterEach(() => {
    session.pickerl57a = true
    cleanup()
  })

  it('names month and year of an overdue §57a on the hit card', () => {
    render(<IntakePickerlLine due={{ due_month: '2020-06', status: 'OVERDUE' }} />)

    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it.each([
    ['unknown', { due_month: null, status: 'UNKNOWN' }],
    ['missing', undefined],
  ])('shows nothing while the due date is %s', (_case, due) => {
    const { container } = render(<IntakePickerlLine due={due} />)

    expect(container).toBeEmptyDOMElement()
  })

  it('shows nothing where the company has no §57a', () => {
    session.pickerl57a = false
    const { container } = render(<IntakePickerlLine due={{ due_month: '2020-06', status: 'OVERDUE' }} />)

    expect(container).toBeEmptyDOMElement()
  })
})
