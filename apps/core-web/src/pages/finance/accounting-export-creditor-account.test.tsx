import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { CreditorAccountDialog } from './accounting-export-creditor-account'

const { fetchWithAuth } = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/client', () => ({ fetchWithAuth }))

const refuse = (status: number, body: object) =>
  fetchWithAuth.mockResolvedValue(new Response(JSON.stringify({ statusCode: status, message: 'x', ...body }), { status }))

async function save() {
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CreditorAccountDialog vendor={{ id: 'ven-1', name: 'Teile Nord' }} onClose={onClose} onSaved={vi.fn()} />
    </QueryClientProvider>,
  )
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '70001' } })
  fireEvent.click(screen.getByRole('button', { name: i18n.t('finance:accountingExportReadiness.creditorAccount.save') }))
  return { onClose, alert: await screen.findByRole('alert') }
}

describe('CreditorAccountDialog refusals (AUT-2890)', () => {
  beforeAll(async () => {
    await ensureNamespaceLoaded('finance')
    await ensureNamespaceLoaded('errors')
  })

  it('names the supplier that already has the number', async () => {
    refuse(409, { code: 'VENDOR_ACCOUNT_NUMBER_TAKEN', existingVendorId: 'ven-2', existingVendorName: 'Lager West' })
    const { alert, onClose } = await save()
    expect(alert).toHaveTextContent('Lager West')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps the general text for any other failure', async () => {
    refuse(500, {})
    const { alert } = await save()
    expect(alert).toHaveTextContent(i18n.t('finance:accountingExportReadiness.creditorAccount.failed'))
  })
})
