import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { can, type Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'

import type { EntityActionDefinition } from './entity-action'
import {
  buildActionDialogHref,
  useActionDialogParam,
  useActionParamOpen,
  useRegistryActionParam,
} from './use-action-dialog-param'

function ActionDialogHarness({ actionId }: { actionId: string | readonly string[] }) {
  const location = useLocation()
  const { open, onOpenChange } = useActionDialogParam(actionId)

  return (
    <div>
      <span data-testid="search">{location.search}</span>
      <button type="button" onClick={() => onOpenChange(true)}>
        open-dialog
      </button>
      {open ? (
        <div role="dialog">
          <span>dialog-open</span>
          <button type="button" onClick={() => onOpenChange(false)}>
            close-dialog
          </button>
        </div>
      ) : null}
    </div>
  )
}

describe('useActionDialogParam', () => {
  afterEach(cleanup)

  it('opens on initial render when ?action=<id> is present and removes the param on close', () => {
    render(
      <MemoryRouter initialEntries={[buildActionDialogHref('/customers', 'customer.create', '?page=2')]}>
        <ActionDialogHarness actionId={['create', 'customer.create']} />
      </MemoryRouter>,
    )

    expect(screen.getByRole('dialog')).toHaveTextContent('dialog-open')
    expect(screen.getByTestId('search')).toHaveTextContent('?page=2&action=customer.create')

    fireEvent.click(screen.getByRole('button', { name: 'close-dialog' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByTestId('search')).toHaveTextContent('?page=2')
  })

  it('sets ?action=<id> when opened imperatively and clears it when closed', () => {
    render(
      <MemoryRouter initialEntries={['/customers']}>
        <ActionDialogHarness actionId="customer.create" />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'open-dialog' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByTestId('search')).toHaveTextContent('?action=customer.create')
  })
})

function OpenerHarness({ onOpen }: { onOpen: () => void }) {
  useActionParamOpen(['create', 'appointment.create'], onOpen)
  return <span data-testid="search">{useLocation().search}</span>
}

describe('useActionParamOpen', () => {
  afterEach(cleanup)

  it('opens once for a matching ?action and removes only that param', () => {
    const onOpen = vi.fn()
    render(
      <MemoryRouter initialEntries={['/workshop/planner?date=2026-08-21&action=create']}>
        <OpenerHarness onOpen={onOpen} />
      </MemoryRouter>,
    )

    expect(onOpen).toHaveBeenCalled()
    expect(screen.getByTestId('search')).toHaveTextContent('?date=2026-08-21')
    expect(screen.getByTestId('search')).not.toHaveTextContent('action')
  })

  it('ignores other or missing action ids', () => {
    const onOpen = vi.fn()
    render(
      <MemoryRouter initialEntries={['/workshop/planner?action=other']}>
        <OpenerHarness onOpen={onOpen} />
      </MemoryRouter>,
    )

    expect(onOpen).not.toHaveBeenCalled()
    expect(screen.getByTestId('search')).toHaveTextContent('?action=other')
  })
})

type ParamRecord = { id: string; status: string }
const paramRun = vi.fn()
const paramDefinitions: EntityActionDefinition<ParamRecord, object>[] = [
  {
    id: 'item.archive',
    kind: 'run',
    label: 'Archive',
    isAllowed: (access) => can(access, 'stock.item.update'),
    isEnabled: (record) => record.status === 'OPEN',
    run: paramRun,
  },
]

function RegistryParamHarness({ access, record }: { access: Access; record: ParamRecord | null }) {
  const [, forceRender] = useState(0)
  useRegistryActionParam(paramDefinitions, record, {}, access)
  return (
    <div>
      <span data-testid="search">{useLocation().search}</span>
      <button type="button" onClick={() => forceRender((count) => count + 1)}>
        rerender
      </button>
    </div>
  )
}

describe('useRegistryActionParam', () => {
  afterEach(() => {
    cleanup()
    paramRun.mockClear()
  })

  // Catches a Cmd+K link that runs twice (re-render before the URL update) or skips the page gate.
  it('runs a registered ?action once with the page gate and removes the param', () => {
    const record = { id: 'r1', status: 'OPEN' }
    render(
      <MemoryRouter initialEntries={['/items/r1?tab=2&action=item.archive']}>
        <RegistryParamHarness access={accessForRole('ADMIN')} record={record} />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'rerender' }))
    expect(paramRun).toHaveBeenCalledTimes(1)
    expect(paramRun).toHaveBeenCalledWith(record, {})
    expect(screen.getByTestId('search')).toHaveTextContent('?tab=2')
  })

  it.each([
    ['a member without access', accessForRole('SALES'), { id: 'r1', status: 'OPEN' }],
    ['a record the action does not apply to', accessForRole('ADMIN'), { id: 'r1', status: 'DONE' }],
  ])('drops the link without running it for %s', (_case, access, record) => {
    render(
      <MemoryRouter initialEntries={['/items/r1?action=item.archive']}>
        <RegistryParamHarness access={access} record={record} />
      </MemoryRouter>,
    )

    expect(paramRun).not.toHaveBeenCalled()
    expect(screen.getByTestId('search')).toBeEmptyDOMElement()
  })

  it('leaves unknown ids and waits while the record is loading', () => {
    const { rerender } = render(
      <MemoryRouter initialEntries={['/items/r1?action=item.archive']}>
        <RegistryParamHarness access={accessForRole('ADMIN')} record={null} />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('search')).toHaveTextContent('?action=item.archive')

    rerender(
      <MemoryRouter initialEntries={['/items/r1?action=item.archive']}>
        <RegistryParamHarness access={accessForRole('ADMIN')} record={{ id: 'r1', status: 'OPEN' }} />
      </MemoryRouter>,
    )
    expect(paramRun).toHaveBeenCalledTimes(1)

    cleanup()
    render(
      <MemoryRouter initialEntries={['/items/r1?action=recordTyreMeasurement']}>
        <RegistryParamHarness access={accessForRole('ADMIN')} record={{ id: 'r1', status: 'OPEN' }} />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('search')).toHaveTextContent('?action=recordTyreMeasurement')
  })
})
