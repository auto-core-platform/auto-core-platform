import * as React from 'react'
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { RequirePermission } from './RequirePermission'
import { accessForRole } from './test-access'
import { NO_ACCESS, type Access } from './access'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access, listeners: new Set<() => void>() }))

vi.mock('./use-access', () => ({
  useAccess: () => React.useSyncExternalStore(
    (listener) => {
      mocks.listeners.add(listener)
      return () => mocks.listeners.delete(listener)
    },
    () => mocks.access,
  ),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function setAccess(access: Access) {
  mocks.access = access
  mocks.listeners.forEach((listener) => listener())
}

describe('RequirePermission', () => {
  it('closes the view to the no-access state when the permission is lost', () => {
    setAccess(accessForRole('SALES'))
    render(
      <RequirePermission anyOf={['workshop.estimate.read']}>
        <p>estimates</p>
      </RequirePermission>,
    )
    expect(screen.getByText('estimates')).toBeInTheDocument()

    act(() => setAccess(accessForRole('TECH')))

    expect(screen.queryByText('estimates')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
  })

  it('shows nothing of the view before the answer is in', () => {
    setAccess(NO_ACCESS)
    render(
      <RequirePermission anyOf={['workshop.estimate.read']}>
        <p>estimates</p>
      </RequirePermission>,
    )
    expect(screen.queryByText('estimates')).not.toBeInTheDocument()
    expect(screen.queryByText('access.none')).not.toBeInTheDocument()
  })
})
