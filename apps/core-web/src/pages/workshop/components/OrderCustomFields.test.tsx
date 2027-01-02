import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { createAppQueryClient } from '@/api/query-client'
import { workshopKeys } from '@/api/workshop/keys'
import { useWorkshopOrder } from '@/api/workshop/orders'
import { changeUiLanguage } from '@/lib/i18n'
import { OrderCustomFields } from './OrderCustomFields'

const mockFetch = vi.fn()
const mockFetchJson = vi.fn()
const mockAccess = vi.fn()

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: (...args: unknown[]) => mockFetch(...args),
}))
vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: (...args: unknown[]) => mockFetchJson(...args),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => mockAccess() }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { customFieldsEnabled: true } }),
}))

const definition = (key: string, label: string, over: Record<string, unknown> = {}) => ({
  id: key,
  entity: 'WORKSHOP_ORDER',
  key,
  label,
  type: 'TEXT',
  options: null,
  purpose: 'p',
  archived: false,
  reserved_key: false,
  ...over,
})

let definitions: unknown[]
/** The stored order, as a fresh read answers it. */
let stored: Record<string, unknown>
/** Refusal of the next save, if any. */
let refusal: { status: number; code: string } | null
let patches: Record<string, unknown>[]
let client: QueryClient

const order = (over: Record<string, unknown> = {}) => ({
  id: 'o-1',
  order_number: 'WA-1',
  status: 'IN_PROGRESS',
  purpose: 'CUSTOMER',
  tasks: [],
  vehicle: {},
  custom_fields: { freigabe: 'A', tank: 'voll' },
  ...over,
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function Page() {
  const { data } = useWorkshopOrder('o-1')
  return data ? <OrderCustomFields order={data} /> : null
}

async function renderOrder() {
  client = createAppQueryClient()
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  )
}

const section = () => screen.findByTestId('custom-fields-section-workshop_order')

/** The resting value of a text field is a button named by what it shows. */
const display = async (shown: string) => within(await section()).findByRole('button', { name: shown })

async function edit(label: string, shown: string, value: string) {
  fireEvent.click(await display(shown))
  const input = screen.getByRole('textbox', { name: label })
  fireEvent.change(input, { target: { value } })
  fireEvent.keyDown(input, { key: 'Enter' })
  return input
}

describe('OrderCustomFields (AUT-4284)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
    definitions = [definition('freigabe', 'Freigabe'), definition('tank', 'Tankstand')]
    stored = order()
    refusal = null
    patches = []
    mockAccess.mockReturnValue(accessForRole('OWNER'))
    mockFetchJson.mockImplementation(async () => definitions)
    mockFetch.mockImplementation(async (_url: string, init?: { method?: string; body?: string }) => {
      if (init?.method !== 'PATCH') return json(stored)
      const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>
      patches.push(body)
      if (refusal) {
        const { status, code } = refusal
        refusal = null
        return json({ statusCode: status, code, message: code }, status)
      }
      stored = order({ custom_fields: { ...(stored.custom_fields as object), ...(body.custom_fields as object) } })
      return json(stored)
    })
  })

  afterEach(() => {
    mockFetch.mockReset()
    mockFetchJson.mockReset()
  })

  it('shows the order values and saves only the changed key with the value it started from', async () => {
    await renderOrder()
    await edit('Freigabe', 'A', 'B')
    await waitFor(() => expect(patches).toHaveLength(1))
    expect(patches[0]).toEqual({ custom_fields: { freigabe: 'B' }, expectedCustomFields: { freigabe: 'A' } })
  })

  it('is hidden when no order field exists', async () => {
    definitions = []
    await renderOrder()
    await waitFor(() => expect(mockFetchJson).toHaveBeenCalled())
    expect(screen.queryByTestId('custom-fields-section-workshop_order')).not.toBeInTheDocument()
  })

  it.each([
    ['an invoiced order', order({ status: 'INVOICED' }), 'OWNER'],
    ['a cancelled order', order({ status: 'CANCELLED' }), 'OWNER'],
    ['a finished preparation order', order({ status: 'COMPLETED', purpose: 'STOCK_PREP' }), 'OWNER'],
    ['a member without the right to change orders', order(), 'ACCOUNTING'],
  ] as const)('shows the values read-only on %s', async (_case, shown, role) => {
    stored = shown
    // The definitions stay readable: only changing the order is denied.
    const access = accessForRole('OWNER')
    const readOnly = accessForRole(role)
    mockAccess.mockReturnValue(
      role === 'OWNER' ? access : { ...access, permissions: new Set([...readOnly.permissions, 'custom_field.definition.read']) },
    )
    await renderOrder()
    const values = await section()
    expect(within(values).getByText('voll')).toBeInTheDocument()
    expect(within(values).queryByRole('button', { name: 'voll' })).not.toBeInTheDocument()
  })

  it('keeps the input on a conflict, reloads on request and then saves over the stored value', async () => {
    await renderOrder()
    await section()
    refusal = { status: 409, code: 'WORKSHOP_ORDER_FIELD_STALE' }
    stored = order({ custom_fields: { freigabe: 'Kollege', tank: 'voll' } })
    const input = await edit('Freigabe', 'A', 'Meins')

    const notice = await screen.findByRole('alert')
    expect(notice).toHaveTextContent('Inzwischen geändert.')
    expect(notice).toHaveTextContent('Ihre Eingabe: Meins')
    expect(input).toHaveValue('Meins')

    fireEvent.click(within(notice).getByRole('button', { name: 'Neu laden' }))
    await waitFor(() => expect(notice).toHaveTextContent('Gespeichert ist: Kollege'))
    expect(input).toHaveValue('Meins')
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(patches).toHaveLength(2))
    expect(patches[1]).toEqual({ custom_fields: { freigabe: 'Meins' }, expectedCustomFields: { freigabe: 'Kollege' } })
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('closes the conflict notice when the edit is cancelled', async () => {
    await renderOrder()
    await section()
    refusal = { status: 409, code: 'WORKSHOP_ORDER_FIELD_STALE' }
    const input = await edit('Freigabe', 'A', 'Meins')
    await screen.findByRole('alert')
    await waitFor(() => expect(input).toBeEnabled())

    fireEvent.keyDown(input, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('saves the value the editor opened with when it is typed again after a reload', async () => {
    await renderOrder()
    await section()
    refusal = { status: 409, code: 'WORKSHOP_ORDER_FIELD_STALE' }
    stored = order({ custom_fields: { freigabe: 'Kollege', tank: 'voll' } })
    const input = await edit('Freigabe', 'A', 'Meins')
    const notice = await screen.findByRole('alert')
    fireEvent.click(within(notice).getByRole('button', { name: 'Neu laden' }))
    await waitFor(() => expect(notice).toHaveTextContent('Gespeichert ist: Kollege'))

    fireEvent.change(input, { target: { value: 'A' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(patches).toHaveLength(2))
    expect(patches[1]).toEqual({ custom_fields: { freigabe: 'A' }, expectedCustomFields: { freigabe: 'Kollege' } })
  })

  it('CF15: drops a field archived in another session and keeps the other input', async () => {
    await renderOrder()
    await section()
    // A refused save leaves the draft of the second field open; leaving the field does not send it again.
    refusal = { status: 500, code: 'INTERNAL_ERROR' }
    const other = await edit('Tankstand', 'voll', 'halb')
    await waitFor(() => expect(patches).toHaveLength(1))
    await waitFor(() => expect(other).toBeEnabled())
    definitions = [definition('freigabe', 'Freigabe', { archived: true }), definition('tank', 'Tankstand')]
    refusal = { status: 422, code: 'CUSTOM_FIELD_UNKNOWN_OR_ARCHIVED' }
    fireEvent.click(await display('A'))
    const gone = screen.getByRole('textbox', { name: 'Freigabe' })
    fireEvent.change(gone, { target: { value: 'B' } })
    fireEvent.keyDown(gone, { key: 'Enter' })

    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Freigabe' })).not.toBeInTheDocument())
    expect(screen.queryByText('Freigabe')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Tankstand' })).toHaveValue('halb')
  })

  it('keeps the shown values when an order answer comes without custom fields', async () => {
    await renderOrder()
    await section()
    client.setQueryData(workshopKeys.order('o-1'), order({ custom_fields: undefined, status: 'COMPLETED' }))
    await waitFor(() => expect(screen.getByText('voll')).toBeInTheDocument())
    client.setQueryData(workshopKeys.order('o-1'), order({ custom_fields: {} }))
    await waitFor(() => expect(screen.queryByText('voll')).not.toBeInTheDocument())
  })
})
