import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Vendor } from '@/api/types'
import deFinance from '../../../../../locales/de/finance.json'
import { VendorOwnCustomerNumber } from './vendor-own-customer-number'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const labels = deFinance.vendors.detail.ownCustomerNumber
const vendor = { id: 'v-1', name: 'Stahlgruber', own_customer_number: 'KD-4711' } as Vendor

function mockClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('VendorOwnCustomerNumber (AUT-1831)', () => {
  it('shows the number with a copy button that writes it to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    mockClipboard(writeText)
    render(<VendorOwnCustomerNumber vendor={vendor} canEdit onSave={vi.fn()} />)

    expect(screen.getByText('KD-4711')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: labels.copy }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(labels.copied))
    expect(writeText).toHaveBeenCalledWith('KD-4711')
  })

  it('reports a failed copy', async () => {
    mockClipboard(vi.fn().mockRejectedValue(new Error('denied')))
    render(<VendorOwnCustomerNumber vendor={vendor} canEdit onSave={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: labels.copy }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(labels.copyFailed))
  })

  it('shows the add hint and no copy button while empty', () => {
    render(<VendorOwnCustomerNumber vendor={{ ...vendor, own_customer_number: null }} canEdit onSave={vi.fn()} />)

    expect(screen.getByText(labels.add)).toBeTruthy()
    expect(screen.queryByRole('button', { name: labels.copy })).toBeNull()
  })

  it('saves an edited number', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<VendorOwnCustomerNumber vendor={vendor} canEdit onSave={onSave} />)

    fireEvent.click(screen.getByRole('button', { name: 'KD-4711' }))
    const input = screen.getByLabelText(labels.aria)
    fireEvent.change(input, { target: { value: ' KD-9 ' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(String(onSave.mock.calls[0][0]).trim()).toBe('KD-9')
  })
})
