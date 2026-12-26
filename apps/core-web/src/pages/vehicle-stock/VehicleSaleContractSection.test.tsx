import { render, renderHook, screen, fireEvent, act } from '@testing-library/react'
import { useState } from 'react'
import { beforeAll, describe, expect, it } from 'vitest'
import { i18n, ensureNamespaceLoaded } from '@/lib/i18n'
import { VehicleSaleContractSection } from './VehicleSaleContractSection'
import { contractFacts, EMPTY_CONTRACT_VALUES, storedContractValues } from './vehicle-sale-contract-form'
import { isWarrantyExcludable } from './vehicle-sale-draft'
import type { VehicleSaleForm } from './useVehicleSaleForm'

beforeAll(async () => {
  await ensureNamespaceLoaded('vehicleStock')
})

function Harness({ excludable = false, shortening = false, locked = false }) {
  const [contract, setContract] = useState(EMPTY_CONTRACT_VALUES)
  const form = {
    contract,
    changeContract: (changes: object) => setContract((current) => ({ ...current, ...changes })),
    warrantyExcludable: excludable,
    shorteningNegotiated: shortening,
  } as unknown as VehicleSaleForm
  return <VehicleSaleContractSection form={form} locked={locked} />
}

describe('VehicleSaleContractSection', () => {
  it('takes known defects, the EU notice and the previous owners', () => {
    render(<Harness />)

    fireEvent.change(screen.getByRole('textbox', { name: 'Bekannte Mängel' }), { target: { value: 'Kratzer' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'EU-Mitteilung zur Gewährleistung gezeigt' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Anzahl Vorbesitzer' }), { target: { value: '2x' } })

    expect(screen.getByRole('textbox', { name: 'Bekannte Mängel' })).toHaveValue('Kratzer')
    expect(screen.getByRole('checkbox', { name: 'EU-Mitteilung zur Gewährleistung gezeigt' })).toBeChecked()
    expect(screen.getByRole('textbox', { name: 'Anzahl Vorbesitzer' })).toHaveValue('2')
  })

  it('offers the exclusion only for a business buyer, off by default', () => {
    const { unmount } = render(<Harness />)
    expect(screen.queryByRole('checkbox', { name: 'Gewährleistung ausgeschlossen' })).not.toBeInTheDocument()
    unmount()

    render(<Harness excludable />)
    expect(screen.getByRole('checkbox', { name: 'Gewährleistung ausgeschlossen' })).not.toBeChecked()
  })

  it('asks for the reason of a shortening only when one is agreed', () => {
    const { unmount } = render(<Harness />)
    expect(screen.queryByRole('textbox', { name: 'Anlass oder Gegenleistung' })).not.toBeInTheDocument()
    unmount()

    render(<Harness shortening />)
    expect(screen.getByRole('textbox', { name: 'Anlass oder Gegenleistung' })).toBeInTheDocument()
  })

  it('is read-only on a locked sale', () => {
    render(<Harness locked />)

    expect(screen.getByRole('textbox', { name: 'Bekannte Mängel' })).toBeDisabled()
  })

  it('has English labels', async () => {
    await act(() => i18n.changeLanguage('en'))
    await ensureNamespaceLoaded('vehicleStock')
    render(<Harness excludable />)

    expect(screen.getByRole('checkbox', { name: 'Warranty excluded' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Known defects' })).toBeInTheDocument()
    await act(() => i18n.changeLanguage('de'))
  })
})

describe('contract request fields', () => {
  it('sends the exclusion only while the buyer can agree to one', () => {
    const values = { ...EMPTY_CONTRACT_VALUES, warrantyExcluded: true, previousOwners: '0' }

    expect(contractFacts(values, true)).toMatchObject({ warranty_excluded: true, previous_owner_count: 0 })
    expect(contractFacts(values, false).warranty_excluded).toBe(false)
    expect(isWarrantyExcludable('COMPANY', false)).toBe(true)
    expect(isWarrantyExcludable('COMPANY', true)).toBe(false)
    expect(isWarrantyExcludable('PRIVATE', false)).toBe(false)
  })

  it('reads a stored sale back into the form', () => {
    const { result } = renderHook(() =>
      storedContractValues({ known_defects: 'Kratzer', previous_owner_count: 3 } as never),
    )

    expect(result.current).toEqual({ ...EMPTY_CONTRACT_VALUES, knownDefects: 'Kratzer', previousOwners: '3' })
  })
})
