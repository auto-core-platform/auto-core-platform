import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerSearch } from './CustomerSearch'
import { QuickCreateCustomer } from './QuickCreateCustomer'
import * as customersApi from '@/api/customers'
import { deCustomers } from '@/test/de-customers'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { accessForRole } from '@/access/test-access'

const role = vi.hoisted(() => ({ current: 'ADMIN' }))

vi.mock('@/api/customers')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current as 'ADMIN') }))
vi.mock('@/components/customers/CustomerDialog', () => ({
  CustomerDialog: ({ initialValues, onCreated }: { initialValues?: object; onCreated?: (customer: object) => void }) => (
    <div role="dialog">
      <output>{JSON.stringify(initialValues)}</output>
      <button type="button" onClick={() => onCreated?.({ id: 'new' })}>save</button>
    </div>
  ),
}))

const hit = (id: string, extra: object = {}) => ({ id, type: 'PRIVATE', first_name: 'Max', last_name: 'Huber', ...extra })

function answer(data: object[], meta: object = {}) {
  vi.mocked(customersApi.useCustomers).mockReturnValue({
    data: { data, meta: { total: data.length, ...meta } },
    isPlaceholderData: false,
  } as unknown as ReturnType<typeof customersApi.useCustomers>)
}

function openAndType(text: string, onChange = vi.fn(), allowCreate = true) {
  renderWithQueryClient(<CustomerSearch value={null} onChange={onChange} quickCreate={allowCreate ? QuickCreateCustomer : undefined} />)
  fireEvent.click(screen.getByRole('combobox'))
  fireEvent.change(screen.getByPlaceholderText(deCustomers.search.searchPlaceholder), { target: { value: text } })
  return onChange
}

const createLabel = (name: string) => deCustomers.search.create.replace('{{name}}', name)

describe('CustomerSearch picker hits', () => {
  beforeEach(() => {
    role.current = 'ADMIN'
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows town, phone and plates under each name and asks for the picker list', () => {
    answer([
      hit('a', { address_city: 'Wels', phone: '0664 1', vehicle_plates: ['WE-1A', 'WE-2B'] }),
      hit('b'),
    ])
    openAndType('Huber')

    expect(screen.getByText('Wels · 0664 1 · WE-1A, WE-2B')).toBeInTheDocument()
    expect(screen.getAllByRole('option', { name: /Max Huber/ })).toHaveLength(2)
    expect(vi.mocked(customersApi.useCustomers).mock.lastCall?.[0]?.filters).toEqual([{ field: 'picker', value: 'true' }])
  })

  it('says when there are more hits than shown', () => {
    answer([hit('a')], { total: 23 })
    openAndType('Huber')

    expect(screen.getByText(deCustomers.search.more.replace('{{shown}}', '1').replace('{{total}}', '23'))).toBeInTheDocument()
  })

  it('offers similar names for a typo', () => {
    answer([hit('a')], { similar: true })
    openAndType('Hubber')

    expect(screen.getByText(new RegExp(deCustomers.search.similar.replace('?', '\\?')))).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Max Huber/ })).toBeInTheDocument()
  })

  it('takes a similar name by keyboard only after the arrows were used', () => {
    answer([hit('a')], { similar: true })
    const onChange = openAndType('Hubber', vi.fn(), false)
    const input = screen.getByPlaceholderText(deCustomers.search.searchPlaceholder)

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }))
  })

  it('creates the typed customer and picks it', async () => {
    answer([])
    const onChange = openAndType('Anna Hubber')

    expect(screen.getByText(deCustomers.search.empty)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: createLabel('Anna Hubber') }))
    expect(screen.getByRole('status')).toHaveTextContent('{"first_name":"Anna","last_name":"Hubber"}')
    fireEvent.click(screen.getByRole('button', { name: 'save' }))

    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ id: 'new' }))
  })

  it.each([
    ['0664 123', '{"phone":"0664 123"}'],
    ['a@b.at', '{"email":"a@b.at"}'],
  ])('prefills %s in the matching field', (typed, values) => {
    answer([])
    openAndType(typed)
    fireEvent.click(screen.getByRole('option', { name: createLabel(typed) }))

    expect(screen.getByRole('status')).toHaveTextContent(values)
  })

  it('offers no create without customer.create', () => {
    role.current = 'TECH'
    answer([])
    openAndType('Hubber')

    expect(screen.queryByRole('option')).not.toBeInTheDocument()
  })

  it('offers no create where the caller does not ask for it', () => {
    answer([])
    openAndType('Hubber', vi.fn(), false)

    expect(screen.queryByRole('option')).not.toBeInTheDocument()
  })
})
