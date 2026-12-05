import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { canReadCustomerNotes } from '@/features/actions/action-role-predicates'
import enCustomers from '../../../../../locales/en/customers.json'
import { MemoryRouter } from 'react-router-dom'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { CustomerNotesCard } from './CustomerNotesCard'

const mocks = vi.hoisted(() => ({
  role: 'SALES' as FixtureRole,
  notesData: [
    {
      id: 'note-unpinned',
      customer_id: 'cust-1',
      body: 'Unpinned older note',
      pinned: false,
      author_member_id: 'mem-1',
      author_role: 'SALES',
      retention_class: 'OPERATIONAL' as const,
      retain_until: '2029-11-25T10:00:00.000Z',
      legal_hold: false,
      created_at: '2026-11-25T11:00:00.000Z',
      updated_at: '2026-11-25T11:00:00.000Z',
    },
    {
      id: 'note-pinned',
      customer_id: 'cust-1',
      body: 'Pinned priority note',
      pinned: true,
      author_member_id: 'mem-1',
      author_role: 'ADMIN',
      retention_class: 'OPERATIONAL' as const,
      retain_until: '2029-11-25T10:00:00.000Z',
      legal_hold: false,
      created_at: '2026-11-24T10:00:00.000Z',
      updated_at: '2026-11-24T10:00:00.000Z',
    },
  ],
  pinMutateAsync: vi.fn().mockResolvedValue({}),
}))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(mocks.role),
}))

vi.mock('@/api/customers', () => ({
  useCustomerNotes: () => ({
    data: { data: mocks.notesData },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
  useCreateCustomerNote: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateCustomerNote: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePinCustomerNote: () => ({ mutateAsync: mocks.pinMutateAsync, isPending: false }),
  useDeleteCustomerNote: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/customers/cust-1']}>
        <CustomerNotesCard customerId='cust-1' />
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('CustomerNotesCard', () => {
  afterEach(async () => {
    cleanup()
    vi.clearAllMocks()
    await i18n.changeLanguage('de')
  })

  it('renders pinned notes on top and triggers pin toggle', () => {
    renderCard()
    const list = screen.getByTestId('customer-notes-list')
    const items = list.querySelectorAll('li')
    expect(items[0]).toHaveAttribute('data-testid', 'customer-note-item-note-pinned')
    expect(items[0]).toHaveAttribute('data-pinned', 'true')
    expect(items[1]).toHaveAttribute('data-testid', 'customer-note-item-note-unpinned')

    const pinButton = screen.getByRole('button', { name: i18n.t('customers:notes.pinAction') })
    fireEvent.click(pinButton)
    expect(mocks.pinMutateAsync).toHaveBeenCalledWith({
      noteId: 'note-unpinned',
      pinned: true,
    })
  })

  it('renders no permanent DSGVO paragraph under the notes textarea (AUT-1113)', () => {
    registerGermanUiForTests()
    renderCard()
    expect(screen.queryByTestId('customer-note-legal-hint')).not.toBeInTheDocument()
    expect(screen.getByTestId('customer-notes-card').textContent).not.toContain('Art. 9 DSGVO')
  })

  it('keeps the Art 9 hint reachable behind the info icon in DE with aria-describedby', async () => {
    registerGermanUiForTests()
    renderCard()
    const trigger = screen.getByRole('button', { name: 'Hinweis zum Datenschutz' })
    expect(trigger).not.toHaveAttribute('title')

    fireEvent.focus(trigger)
    const tooltip = await screen.findByRole('tooltip')
    expect(tooltip.textContent).toBe(i18n.t('customers:notes.legalHint'))
    expect(tooltip).toHaveTextContent('Art. 9 DSGVO')
    expect(trigger).toHaveAttribute('aria-describedby', String(tooltip.id))
  })

  it('shows the English icon label and Art 9 GDPR tooltip when locale is en', async () => {
    i18n.addResourceBundle('en', 'customers', enCustomers, true, true)
    await i18n.changeLanguage('en')
    renderCard()

    expect(screen.queryByTestId('customer-note-legal-hint')).not.toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: 'Privacy note' })
    fireEvent.focus(trigger)
    const tooltip = await screen.findByRole('tooltip')
    expect(tooltip.textContent).toBe(enCustomers.notes.legalHint)
    expect(tooltip).toHaveTextContent('Art. 9 GDPR')
  })

  it('dismisses the privacy tooltip on Escape', async () => {
    registerGermanUiForTests()
    renderCard()
    const trigger = screen.getByRole('button', { name: 'Hinweis zum Datenschutz' })
    fireEvent.focus(trigger)
    await screen.findByRole('tooltip')

    fireEvent.keyDown(document.body, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
  })

  it('hides customer notes for ACCOUNTING, TECH, and DEMO roles', () => {
    expect(canReadCustomerNotes(accessForRole('ACCOUNTING'))).toBe(false)
    expect(canReadCustomerNotes(accessForRole('TECH'))).toBe(false)
    expect(canReadCustomerNotes(accessForRole('DEMO'))).toBe(false)
    expect(canReadCustomerNotes(accessForRole('SALES'))).toBe(true)
    expect(canReadCustomerNotes(accessForRole('ADMIN'))).toBe(true)
    expect(canReadCustomerNotes(accessForRole('OWNER'))).toBe(true)
  })
})
