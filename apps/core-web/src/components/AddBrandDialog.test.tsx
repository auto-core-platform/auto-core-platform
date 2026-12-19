import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AddBrandDialog } from './AddBrandDialog'
import deSettings from '../../../../locales/de/settings.json'

const createBrand = vi.hoisted(() => vi.fn())

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN' as never) }
})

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

  it('saves with a valid logo URL', async () => {
    createBrand.mockResolvedValue({})
    await fillAndSubmit('Cupra', 'https://example.com/logo.png')

    await waitFor(() =>
      expect(createBrand).toHaveBeenCalledWith(expect.objectContaining({ name: 'Cupra', logoUrl: 'https://example.com/logo.png' })),
    )
  })

  it('reports a missing type inline at the type group and sends nothing (AUT-2606)', async () => {
    render(<AddBrandDialog />)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(deSettings.brands.addDialog.trigger) }))
    fireEvent.change(await screen.findByLabelText(deSettings.brands.addDialog.name), { target: { value: 'Cupra' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.brands.addDialog.create }))

    const group = await screen.findByRole('group', { name: deSettings.brands.addDialog.typesLabel })
    expect(group).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(deSettings.brands.addDialog.typeRequired)).toBeInTheDocument()
    expect(createBrand).not.toHaveBeenCalled()
    expect(screen.getByLabelText(deSettings.brands.addDialog.name)).toHaveValue('Cupra')
  })
})
