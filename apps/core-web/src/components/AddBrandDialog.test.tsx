import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AddBrandDialog } from './AddBrandDialog'
import { createHttpError } from '@/lib/error-utils'
import deSettings from '../../../../locales/de/settings.json'

const createBrand = vi.hoisted(() => vi.fn())

vi.mock('@/api/brands', () => ({
  useCreateBrand: () => ({ mutateAsync: createBrand, isPending: false }),
  useUpdateBrand: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

async function fillAndSubmit(name: string, logoUrl = '') {
  render(<AddBrandDialog />)
  fireEvent.click(screen.getByRole('button', { name: new RegExp(deSettings.brands.addDialog.trigger) }))
  fireEvent.change(await screen.findByLabelText(deSettings.brands.addDialog.name), { target: { value: name } })
  fireEvent.click(screen.getByRole('checkbox', { name: deSettings.brands.addDialog.vehicleMake }))
  fireEvent.change(screen.getByLabelText(deSettings.brands.addDialog.logoUrl), { target: { value: logoUrl } })
  fireEvent.click(screen.getByRole('button', { name: deSettings.brands.addDialog.create }))
}

describe('AddBrandDialog field errors (AUT-2149)', () => {
  afterEach(() => {
    cleanup()
    createBrand.mockReset()
  })

  it('shows a taken name at the name field with the existing brand', async () => {
    createBrand.mockRejectedValue(createHttpError('x', 409, { code: 'BRAND_NAME_EXISTS', existingName: 'Cupra' }))
    await fillAndSubmit('  cupra ')

    const alert = await screen.findByText('Die Marke „Cupra“ existiert bereits.')
    expect(alert).toHaveAttribute('id', 'brand-name-error')
    expect(screen.getByLabelText(deSettings.brands.addDialog.name)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText(deSettings.brands.addDialog.name)).toHaveValue('  cupra ')
  })

  it('validates the logo URL at the field and does not call the API', async () => {
    await fillAndSubmit('Cupra', 'kein-link')

    expect(await screen.findByText(deSettings.brands.addDialog.logoUrlInvalid)).toBeInTheDocument()
    expect(screen.getByLabelText(deSettings.brands.addDialog.logoUrl)).toHaveAttribute('aria-invalid', 'true')
    expect(createBrand).not.toHaveBeenCalled()
  })

  it('saves with a valid logo URL', async () => {
    createBrand.mockResolvedValue({})
    await fillAndSubmit('Cupra', 'https://example.com/logo.png')

    await waitFor(() =>
      expect(createBrand).toHaveBeenCalledWith(expect.objectContaining({ name: 'Cupra', logoUrl: 'https://example.com/logo.png' })),
    )
  })
})
