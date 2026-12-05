import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { can } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import deCommon from '../../../../../locales/de/common.json'
import { EntityActionConfirmHost } from './action-confirm-host'
import type { EntityActionDefinition } from './entity-action'
import { RegistryActionButton } from './RegistryActionButton'

type Item = { id: string; enabled: boolean }

describe('RegistryActionButton', () => {
  afterEach(cleanup)

  it('renders a button with data-action-id when allowed and enabled', () => {
    const run = vi.fn()
    const action: EntityActionDefinition<Item, { tag: string }> = {
      id: 'workOrder.jobCardPdf',
      kind: 'run',
      label: 'Arbeitskarte drucken',
      isAllowed: (access) => can(access, 'workshop.order.pdf.generate'),
      isEnabled: (item) => item.enabled,
      run,
    }

    const adminAccess = accessForRole('ADMIN')
    const techAccess = accessForRole('TECH')
    const { rerender } = render(
      <RegistryActionButton
        action={action}
        access={adminAccess}
        record={{ id: 'wo-1', enabled: true }}
        runContext={{ tag: 'ctx' }}
      />,
    )

    const button = screen.getByRole('button', { name: 'Arbeitskarte drucken' })
    expect(button).toHaveAttribute('data-action-id', 'workOrder.jobCardPdf')
    fireEvent.click(button)
    expect(run).toHaveBeenCalledWith({ id: 'wo-1', enabled: true }, { tag: 'ctx' })

    rerender(
      <RegistryActionButton
        action={action}
        access={techAccess}
        record={{ id: 'wo-1', enabled: true }}
        runContext={{ tag: 'ctx' }}
      />,
    )
    expect(screen.queryByRole('button')).not.toBeInTheDocument()

    rerender(
      <RegistryActionButton
        action={action}
        access={adminAccess}
        record={{ id: 'wo-1', enabled: false }}
        runContext={{ tag: 'ctx' }}
      />,
    )
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows a spinner and disables the button while loading', () => {
    const adminAccess = accessForRole('ADMIN')
    const run = vi.fn()
    const action: EntityActionDefinition<Item, Record<string, never>> = {
      id: 'creditNote.print',
      kind: 'run',
      label: 'Drucken',
      isAllowed: () => true,
      isEnabled: () => true,
      run,
    }

    const { rerender } = render(
      <RegistryActionButton
        action={action}
        access={adminAccess}
        record={{ id: 'cn-1', enabled: true }}
        runContext={{}}
      />,
    )
    const idle = screen.getByRole('button', { name: 'Drucken' })
    expect(idle).toBeEnabled()
    expect(idle.querySelector('.animate-spin')).toBeNull()

    rerender(
      <RegistryActionButton
        action={action}
        access={adminAccess}
        record={{ id: 'cn-1', enabled: true }}
        runContext={{}}
        loading
        label="Wird erstellt…"
      />,
    )
    const loading = screen.getByRole('button', { name: 'Wird erstellt…' })
    expect(loading).toBeDisabled()
    expect(loading.querySelector('.animate-spin')).not.toBeNull()
    fireEvent.click(loading)
    expect(run).not.toHaveBeenCalled()
  })

  it('routes destructive button clicks through the shared confirm host', () => {
    const adminAccess = accessForRole('ADMIN')
    const run = vi.fn()
    const action: EntityActionDefinition<Item, Record<string, never>> = {
      id: 'customer.delete',
      kind: 'run',
      label: 'Löschen',
      destructive: true,
      confirm: {
        title: 'Kunde löschen',
        description: 'Diesen Kunden wirklich löschen?',
      },
      isAllowed: () => true,
      isEnabled: () => true,
      run,
    }

    render(
      <>
        <RegistryActionButton
          action={action}
          access={adminAccess}
          record={{ id: 'cust-1', enabled: true }}
          runContext={{}}
        />
        <EntityActionConfirmHost />
      </>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Löschen' }))
    expect(run).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Diesen Kunden wirklich löschen?')

    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.confirm }))
    expect(run).toHaveBeenCalledTimes(1)
  })
})
