import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { TyreSetFormDialog } from './TyreSetFormDialog'

registerGermanUiForTests()

const mutateAsync = vi.fn().mockResolvedValue({})
const settingsQuery = vi.fn()

vi.mock('@/api/tyre-storage', () => ({
  useUpdateTyreSet: () => ({ mutateAsync }),
  useTyreStorageSettings: (options: unknown) => {
    settingsQuery(options)
    return { data: { summerSwapMonth: 3, summerSwapDay: 1, winterSwapMonth: 10, winterSwapDay: 1 } }
  },
}))

vi.mock('./TyreSetOwnerField', () => ({
  TyreSetOwnerField: ({ onChange }: { onChange: (customer: { id: string }) => void }) => (
    <button type="button" onClick={() => onChange({ id: 'cust-2' })}>pick-owner</button>
  ),
}))

const existingSet = {
  id: 'set-1',
  number: 'TS-000042',
  customerId: 'cust-1',
  siteId: 'site-1',
  label: 'Winter',
  season: 'WINTER' as const,
  tyreCount: 4,
  rimType: 'NONE' as const,
  status: 'IN_STORAGE' as const,
  dotCodes: [],
  plannedSwapOn: '2027-10-01',
}

describe('TyreSetFormDialog', () => {
  it('loads the settings only while it is open', () => {
    const { rerender } = render(<TyreSetFormDialog open={false} onOpenChange={() => {}} existing={null} />)
    expect(settingsQuery).toHaveBeenLastCalledWith({ enabled: false })

    rerender(<TyreSetFormDialog open onOpenChange={() => {}} existing={existingSet} />)
    expect(settingsQuery).toHaveBeenLastCalledWith({ enabled: true })
  })

  it('edits label, season, planned swap date, bin and dimension without a storage location', async () => {
    mutateAsync.mockClear()
    const onOpenChange = vi.fn()
    render(<TyreSetFormDialog open onOpenChange={onOpenChange} existing={existingSet} />)

    expect(screen.queryByText('Lagerort')).not.toBeInTheDocument()
    expect(screen.getByText(deInventory.tyreStorage.form.editTitle)).toBeInTheDocument()

    const swapInput = screen.getByLabelText(deInventory.tyreStorage.form.plannedSwapOn) as HTMLInputElement
    expect(swapInput.value).toBe('01.10.2027')

    fireEvent.change(swapInput, { target: { value: '15.03.2027' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({
        id: 'set-1',
        body: { label: 'Winter', season: 'WINTER', plannedSwapOn: '2027-03-15' },
      })
    })
  })

  it('restores the stored date when the season is switched away and back', async () => {
    mutateAsync.mockClear()
    const manual = { ...existingSet, plannedSwapOn: '2027-11-05' }
    render(<TyreSetFormDialog open onOpenChange={() => {}} existing={manual} />)
    const swapInput = screen.getByLabelText(deInventory.tyreStorage.form.plannedSwapOn) as HTMLInputElement
    const pickSeason = async (name: string) => {
      fireEvent.keyDown(screen.getByLabelText(deInventory.tyreStorage.form.season), { key: 'ArrowDown' })
      fireEvent.click(await screen.findByRole('option', { name }))
    }

    await pickSeason(deInventory.tyreStorage.list.filters.summer)
    expect(swapInput.value).not.toBe('05.11.2027')
    await pickSeason(deInventory.tyreStorage.list.filters.winter)
    expect(swapInput.value).toBe('05.11.2027')
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'set-1', body: { label: 'Winter', season: 'WINTER' } })
    })
  })

  it.each([
    ['types the stored date back in', '2027-11-05', '05.11.2027', '2027-11-05'],
    ['clears the date on a set without one', null, '', null],
  ])('sends the shown date when the user changes the season and %s', async (_label, stored, typed, sent) => {
    mutateAsync.mockClear()
    render(<TyreSetFormDialog open onOpenChange={() => {}} existing={{ ...existingSet, plannedSwapOn: stored }} />)
    const swapInput = screen.getByLabelText(deInventory.tyreStorage.form.plannedSwapOn) as HTMLInputElement

    fireEvent.keyDown(screen.getByLabelText(deInventory.tyreStorage.form.season), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: deInventory.tyreStorage.list.filters.summer }))
    fireEvent.change(swapInput, { target: { value: typed } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({
        id: 'set-1',
        body: { label: 'Winter', season: 'SUMMER', plannedSwapOn: sent },
      })
    })
  })

  it('sends a newly picked owner', async () => {
    mutateAsync.mockClear()
    render(<TyreSetFormDialog open onOpenChange={() => {}} existing={existingSet} />)

    fireEvent.click(screen.getByRole('button', { name: 'pick-owner' }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({
        id: 'set-1',
        body: { label: 'Winter', season: 'WINTER', customerId: 'cust-2' },
      })
    })
  })

  it.each([
    ['preselects the known rim type and sends a changed one', 'STEEL' as const, 'Stahlfelge'],
    ['preselects nothing for an unknown rim type and sends the first choice', null, null],
  ])('%s', async (_name, stored, preselected) => {
    mutateAsync.mockClear()
    render(<TyreSetFormDialog open onOpenChange={() => {}} existing={{ ...existingSet, rimType: stored }} />)
    const checked = screen.queryAllByRole('radio').filter((radio) => (radio as HTMLInputElement).checked)
    expect(checked.map((radio) => radio.closest('label')?.textContent)).toEqual(preselected ? [preselected] : [])

    fireEvent.click(screen.getByRole('radio', { name: 'Alufelge' }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'set-1', body: { label: 'Winter', season: 'WINTER', rimType: 'ALLOY' } })
    })
  })

  it('omits plannedSwapOn when unchanged so existing dates are preserved', async () => {
    mutateAsync.mockClear()
    render(<TyreSetFormDialog open onOpenChange={() => {}} existing={existingSet} />)

    const labelInput = screen.getByLabelText(deInventory.tyreStorage.form.label)
    fireEvent.change(labelInput, { target: { value: 'Winter Neu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({
        id: 'set-1',
        body: { label: 'Winter Neu', season: 'WINTER' },
      })
    })
  })
})
