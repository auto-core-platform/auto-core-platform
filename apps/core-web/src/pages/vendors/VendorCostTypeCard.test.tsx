import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Vendor } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { VendorCostTypeCard } from './VendorCostTypeCard'
import { VendorSaveBar } from './VendorSaveBar'

const mutateAsync = vi.fn()
vi.mock('@/api/vendors', () => ({ useUpdateVendor: () => ({ mutateAsync, isPending: false }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

registerGermanUiForTests()

const texts = deFinance.vendors.detail.costType
const saveBar = deFinance.vendors.detail.saveBar
const renderCard = (ui: React.ReactElement) => render(ui, { wrapper: VendorSaveBar })
const costTypes = deFinance.purchaseBills.costType
const vendor = { id: 'v-1', name: 'Vermieter', default_cost_type: null } as Vendor
const select = () => screen.getByRole('combobox', { name: texts.title })
const save = () => fireEvent.click(screen.getByRole('button', { name: saveBar.save }))

beforeEach(() => {
  vi.clearAllMocks()
  mutateAsync.mockResolvedValue({})
})

describe('VendorCostTypeCard (AUT-3274)', () => {
  it('saves the chosen cost type of the supplier', async () => {
    renderCard(<VendorCostTypeCard vendor={vendor} canEdit />)

    expect(select()).toHaveValue('')
    fireEvent.change(select(), { target: { value: 'RENT' } })
    save()

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(texts.saved))
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'v-1', data: { defaultCostType: 'RENT' } })
  })

  it('clears a stored cost type with "no cost type"', async () => {
    renderCard(<VendorCostTypeCard vendor={{ ...vendor, default_cost_type: 'ENERGY' }} canEdit />)

    expect(select()).toHaveValue('ENERGY')
    fireEvent.change(select(), { target: { value: '' } })
    save()

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'v-1', data: { defaultCostType: null } }))
  })

  it('reports a failed save', async () => {
    mutateAsync.mockRejectedValue(new Error('down'))
    renderCard(<VendorCostTypeCard vendor={vendor} canEdit />)

    fireEvent.change(select(), { target: { value: 'RENT' } })
    save()

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('is read-only without the edit right', () => {
    renderCard(<VendorCostTypeCard vendor={vendor} canEdit={false} />)

    expect(select()).toBeDisabled()
    expect(screen.queryByRole('button', { name: saveBar.save })).not.toBeInTheDocument()
  })

  it('offers the seven cost types in DE and EN', () => {
    renderCard(<VendorCostTypeCard vendor={vendor} canEdit />)

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      costTypes.none,
      costTypes.PARTS,
      costTypes.FREIGHT,
      costTypes.PACKAGING,
      costTypes.RENT,
      costTypes.ENERGY,
      costTypes.EXTERNAL_SERVICE,
      costTypes.OTHER,
    ])
    expect(Object.keys(enFinance.purchaseBills.costType)).toEqual(Object.keys(costTypes))
    expect(enFinance.vendors.detail.costType.title).toBeTruthy()
  })
})
