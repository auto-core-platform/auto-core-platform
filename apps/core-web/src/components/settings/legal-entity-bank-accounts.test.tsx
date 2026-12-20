import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import deSettings from '../../../../../locales/de/settings.json'
import { LegalEntityBankAccounts } from './legal-entity-bank-accounts'

registerGermanUiForTests()

const fetchJsonWithAuth = vi.hoisted(() => vi.fn())
vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: (...args: unknown[]) => fetchJsonWithAuth(...args),
}))

const ACCOUNT = { id: 'acc-1', iban: 'AT022050302101023600', label: 'Sparkasse' }
const copy = deSettings.legalEntities.bankAccounts

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <LegalEntityBankAccounts legalEntityId="le-1" />
    </QueryClientProvider>,
  )
}

describe('LegalEntityBankAccounts (AUT-2922)', () => {
  afterEach(() => {
    cleanup()
    fetchJsonWithAuth.mockReset()
  })

  it('lists additional accounts and shows the empty state', async () => {
    fetchJsonWithAuth.mockResolvedValueOnce([ACCOUNT])
    renderSection()
    expect(await screen.findByText(ACCOUNT.iban)).toBeInTheDocument()
    expect(screen.getByText('Sparkasse')).toBeInTheDocument()
    cleanup()
    fetchJsonWithAuth.mockResolvedValueOnce([])
    renderSection()
    expect(await screen.findByText(copy.empty)).toBeInTheDocument()
  })

  it('disables Add with a visible reason until an IBAN is entered', async () => {
    fetchJsonWithAuth.mockResolvedValue([])
    renderSection()
    const add = await screen.findByRole('button', { name: copy.add })
    expect(add).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.reasonIban)
    fireEvent.change(screen.getByLabelText(deSettings.legalEntities.seller.fields.iban), {
      target: { value: ACCOUNT.iban },
    })
    expect(add).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
  })

  it('adds an account with the typed IBAN and label', async () => {
    fetchJsonWithAuth.mockResolvedValue([])
    renderSection()
    fireEvent.change(await screen.findByLabelText(deSettings.legalEntities.seller.fields.iban), {
      target: { value: ACCOUNT.iban },
    })
    fireEvent.change(screen.getByLabelText(copy.label), { target: { value: 'Sparkasse' } })
    fireEvent.click(screen.getByRole('button', { name: copy.add }))
    await waitFor(() =>
      expect(fetchJsonWithAuth).toHaveBeenCalledWith(
        '/api/legal-entities/le-1/bank-accounts',
        expect.any(String),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ iban: ACCOUNT.iban, label: 'Sparkasse' }),
        }),
      ),
    )
  })

  it('reports an IBAN of another legal entity inline at save time', async () => {
    fetchJsonWithAuth.mockImplementation((_url: string, _msg: string, init?: { method?: string }) =>
      init?.method === 'POST'
        ? Promise.reject(
            Object.assign(new Error('conflict'), {
              status: 409,
              data: { code: 'LEGAL_ENTITY_IBAN_IN_USE', message: 'in use' },
            }),
          )
        : Promise.resolve([]),
    )
    renderSection()
    fireEvent.change(await screen.findByLabelText(deSettings.legalEntities.seller.fields.iban), {
      target: { value: ACCOUNT.iban },
    })
    fireEvent.click(screen.getByRole('button', { name: copy.add }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Diese IBAN gehört bereits zu einem Rechtsträger')
  })

  it('removes an account', async () => {
    fetchJsonWithAuth.mockResolvedValue([ACCOUNT])
    renderSection()
    await screen.findByText(ACCOUNT.iban)
    fireEvent.click(screen.getByRole('button', { name: copy.removeAria.replace('{{iban}}', ACCOUNT.iban) }))
    await waitFor(() =>
      expect(fetchJsonWithAuth).toHaveBeenCalledWith(
        '/api/legal-entities/le-1/bank-accounts/acc-1',
        expect.any(String),
        { method: 'DELETE' },
      ),
    )
  })
})
